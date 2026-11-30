import { Client } from 'pg'
import * as dotenv from 'dotenv'
import dns from 'dns'

dns.setDefaultResultOrder('ipv4first')

dotenv.config({ path: '.env.local' })

const dbUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL
if (!dbUrl) {
  console.error('DATABASE_URL_UNPOOLED is missing!')
  process.exit(1)
}

const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
})

async function run() {
  await client.connect()
  console.log('Connected to Neon Lakebase Postgres!')

  // 1. Setup helper functions
  console.log('1. Setting up helper functions...')
  await client.query(`
    CREATE OR REPLACE FUNCTION public.uid() RETURNS UUID AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$ LANGUAGE sql STABLE;

    CREATE OR REPLACE FUNCTION public.role() RETURNS TEXT AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'anon');
    $$ LANGUAGE sql STABLE;
  `)

  // 2. Types
  console.log('2. Creating custom types...')
  await client.query(`
    DO $$ BEGIN
      CREATE TYPE user_role AS ENUM ('admin', 'staff');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE unit_type AS ENUM ('countable', 'whole');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE adjustment_type AS ENUM ('increase', 'decrease');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE prescription_status AS ENUM ('pending', 'completed', 'cancelled');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE refund_status AS ENUM ('none', 'partial', 'full');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE payment_method AS ENUM ('cash', 'card', 'transfer', 'online');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE alert_type AS ENUM ('low_stock', 'expiry');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE alert_status AS ENUM ('active', 'resolved');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE fulfillment_method AS ENUM ('pickup', 'delivery');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE payment_status AS ENUM ('pending', 'paid', 'failed');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE order_status AS ENUM ('pending', 'processing', 'ready_for_pickup', 'out_for_delivery', 'completed', 'cancelled', 'paid_unfulfillable');
    EXCEPTION WHEN duplicate_object THEN null; END $$;
  `)

  // 3. Helper update_updated_at_column
  console.log('3. Creating triggers and helper functions...')
  await client.query(`
    CREATE OR REPLACE FUNCTION update_updated_at_column()
    RETURNS TRIGGER AS $$
    BEGIN
        NEW.updated_at = NOW();
        RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `)

  // 4. Tables
  console.log('4. Creating tables...')
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.app_users (
        id UUID PRIMARY KEY,
        role user_role NOT NULL DEFAULT 'staff',
        is_active BOOLEAN NOT NULL DEFAULT true,
        whatsapp_number TEXT UNIQUE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.drugs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        dose TEXT NOT NULL,
        nafdac_number TEXT,
        category TEXT NOT NULL,
        manufacturer TEXT,
        form TEXT NOT NULL,
        unit_type unit_type NOT NULL,
        pack_size INTEGER,
        low_stock_threshold INTEGER,
        expiry_warning_days INTEGER,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.batches (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        drug_id UUID NOT NULL REFERENCES public.drugs(id) ON DELETE RESTRICT,
        batch_number TEXT,
        quantity_received INTEGER NOT NULL,
        quantity_remaining INTEGER NOT NULL,
        reserved_quantity INTEGER NOT NULL DEFAULT 0,
        cost_price_per_unit DECIMAL(10,2) NOT NULL,
        selling_price_per_unit DECIMAL(10,2) NOT NULL,
        manufacturing_date DATE,
        expiry_date DATE NOT NULL,
        date_received TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        received_by UUID REFERENCES public.app_users(id),
        CONSTRAINT quantity_check CHECK (quantity_remaining >= 0),
        CONSTRAINT reserved_check CHECK (reserved_quantity >= 0 AND reserved_quantity <= quantity_remaining)
    );

    CREATE TABLE IF NOT EXISTS public.stock_adjustments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE RESTRICT,
        drug_id UUID NOT NULL REFERENCES public.drugs(id) ON DELETE RESTRICT,
        adjustment_type adjustment_type NOT NULL,
        quantity INTEGER NOT NULL,
        previous_quantity INTEGER NOT NULL,
        resulting_quantity INTEGER NOT NULL,
        reason TEXT NOT NULL,
        notes TEXT,
        adjusted_by UUID REFERENCES public.app_users(id),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.prescriptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        status prescription_status NOT NULL DEFAULT 'pending',
        total_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
        payment_method payment_method,
        receipt_number TEXT UNIQUE,
        created_by UUID REFERENCES public.app_users(id),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        confirmed_at TIMESTAMP WITH TIME ZONE,
        refund_status refund_status NOT NULL DEFAULT 'none',
        refunded_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
        payment_reference TEXT UNIQUE
    );

    CREATE TABLE IF NOT EXISTS public.prescription_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        prescription_id UUID NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
        drug_id UUID NOT NULL REFERENCES public.drugs(id) ON DELETE RESTRICT,
        batch_id UUID NOT NULL REFERENCES public.batches(id) ON DELETE RESTRICT,
        quantity INTEGER NOT NULL,
        unit_price DECIMAL(10,2) NOT NULL,
        subtotal DECIMAL(10,2) NOT NULL,
        refunded_quantity INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS public.refund_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        prescription_id UUID NOT NULL REFERENCES public.prescriptions(id) ON DELETE RESTRICT,
        processed_by UUID REFERENCES public.app_users(id),
        item_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        reason TEXT NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        restocked BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.alert_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        type alert_type NOT NULL,
        drug_id UUID NOT NULL REFERENCES public.drugs(id) ON DELETE CASCADE,
        batch_id UUID REFERENCES public.batches(id) ON DELETE CASCADE,
        status alert_status NOT NULL DEFAULT 'active',
        notified_via_email BOOLEAN NOT NULL DEFAULT false,
        notified_via_sms BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        resolved_at TIMESTAMP WITH TIME ZONE
    );

    CREATE TABLE IF NOT EXISTS public.reconciliations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        date_start TIMESTAMP WITH TIME ZONE NOT NULL,
        date_end TIMESTAMP WITH TIME ZONE NOT NULL,
        staff_id UUID REFERENCES public.app_users(id),
        system_cash DECIMAL(10,2) NOT NULL DEFAULT 0,
        actual_cash DECIMAL(10,2) NOT NULL DEFAULT 0,
        system_pos DECIMAL(10,2) NOT NULL DEFAULT 0,
        actual_pos DECIMAL(10,2) NOT NULL DEFAULT 0,
        system_transfer DECIMAL(10,2) NOT NULL DEFAULT 0,
        actual_transfer DECIMAL(10,2) NOT NULL DEFAULT 0,
        created_by UUID REFERENCES public.app_users(id),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.system_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        admin_name TEXT NOT NULL DEFAULT 'System Admin',
        admin_email TEXT NOT NULL DEFAULT 'admin@pharmly.com',
        admin_phone TEXT NOT NULL DEFAULT '+234 800 000 0000',
        pharmacy_name TEXT NOT NULL DEFAULT 'Pharmly',
        pharmacy_address TEXT NOT NULL DEFAULT '123 Health Ave, Medical District',
        pharmacy_phone TEXT NOT NULL DEFAULT '+234 123 456 7890',
        pharmacy_email TEXT NOT NULL DEFAULT 'hello@pharmly.com',
        pharmacy_logo_url TEXT NOT NULL DEFAULT '',
        receipt_message TEXT NOT NULL DEFAULT 'Thank you for your patronage!\nPlease keep this receipt for your records.',
        global_low_stock_threshold INTEGER NOT NULL DEFAULT 50,
        global_expiry_warning_days INTEGER NOT NULL DEFAULT 90,
        pending_prescription_timeout_mins INTEGER NOT NULL DEFAULT 30,
        default_payment_method TEXT NOT NULL DEFAULT 'cash',
        enable_receipt_printing BOOLEAN NOT NULL DEFAULT true,
        allow_return_to_stock BOOLEAN NOT NULL DEFAULT true,
        email_notifications BOOLEAN NOT NULL DEFAULT true,
        sms_notifications BOOLEAN NOT NULL DEFAULT false,
        notification_email TEXT NOT NULL DEFAULT 'admin@pharmly.com',
        notification_phone TEXT NOT NULL DEFAULT '+234 800 000 0000',
        notify_low_stock BOOLEAN NOT NULL DEFAULT true,
        notify_expiry BOOLEAN NOT NULL DEFAULT true,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    INSERT INTO public.system_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

    CREATE TABLE IF NOT EXISTS public.storefront_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pharmacy_name TEXT NOT NULL DEFAULT 'My Pharmacy',
        logo_url TEXT,
        homepage_text TEXT,
        about_us_text TEXT,
        contact_email TEXT,
        contact_phone TEXT,
        contact_address TEXT,
        color_primary TEXT DEFAULT '#000000',
        color_secondary TEXT DEFAULT '#ffffff',
        delivery_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
        pcn_licence_number TEXT,
        display_pcn BOOLEAN NOT NULL DEFAULT false,
        max_qty_per_reservation INT DEFAULT 100,
        max_concurrent_holds INT DEFAULT 5,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    INSERT INTO public.storefront_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

    CREATE TABLE IF NOT EXISTS public.otc_listings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        drug_id UUID NOT NULL REFERENCES public.drugs(id) ON DELETE CASCADE UNIQUE,
        listed BOOLEAN NOT NULL DEFAULT false,
        images TEXT[] NOT NULL DEFAULT '{}',
        description_override TEXT,
        price_override DECIMAL(10,2),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.stock_reservations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        source TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW() + INTERVAL '30 minutes',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        created_by UUID,
        created_by_role TEXT
    );

    CREATE TABLE IF NOT EXISTS public.stock_reservation_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        reservation_id UUID NOT NULL REFERENCES public.stock_reservations(id) ON DELETE CASCADE,
        drug_id UUID NOT NULL REFERENCES public.drugs(id),
        batch_id UUID NOT NULL REFERENCES public.batches(id),
        quantity INT NOT NULL,
        unit_price DECIMAL(10,2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS public.otc_orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        fulfillment_method fulfillment_method NOT NULL,
        delivery_address TEXT,
        line_items JSONB NOT NULL,
        total_amount DECIMAL(10,2) NOT NULL,
        payment_status payment_status NOT NULL DEFAULT 'pending',
        order_status order_status NOT NULL DEFAULT 'processing',
        receipt_number TEXT,
        payment_reference TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.whatsapp_sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
        chat_history JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        UNIQUE(user_id)
    );
  `)

  // 5. Functions & Procedures
  console.log('5. Creating stored procedures & functions...')
  await client.query(`
    CREATE OR REPLACE FUNCTION public.is_admin()
    RETURNS BOOLEAN AS $$
    BEGIN
      RETURN TRUE;
    END;
    $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

    CREATE OR REPLACE FUNCTION public.is_staff()
    RETURNS BOOLEAN AS $$
    BEGIN
      RETURN TRUE;
    END;
    $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

    CREATE OR REPLACE FUNCTION public.pos_create_prescription(p_items JSONB)
    RETURNS JSONB
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_user_id UUID;
        v_prescription_id UUID;
        v_total_amount DECIMAL(10,2) := 0;
        v_item JSONB;
        v_batch RECORD;
        v_subtotal DECIMAL(10,2);
    BEGIN
        v_user_id := COALESCE(public.uid(), (SELECT id FROM public.app_users WHERE role = 'admin' LIMIT 1));

        IF jsonb_array_length(p_items) = 0 THEN
            RAISE EXCEPTION 'Cannot create prescription with no items';
        END IF;

        INSERT INTO public.prescriptions (status, total_amount, created_by, created_at)
        VALUES ('pending', 0, v_user_id, NOW())
        RETURNING id INTO v_prescription_id;

        FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) ORDER BY value->>'batch_id'
        LOOP
            IF (v_item->>'quantity')::INT <= 0 THEN
                RAISE EXCEPTION 'Quantity must be positive';
            END IF;

            SELECT * INTO v_batch 
            FROM public.batches 
            WHERE id = (v_item->>'batch_id')::UUID 
            FOR UPDATE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Batch % not found', v_item->>'batch_id';
            END IF;

            IF v_batch.drug_id != (v_item->>'drug_id')::UUID THEN
                RAISE EXCEPTION 'Batch % does not belong to drug %', v_batch.id, v_item->>'drug_id';
            END IF;

            IF v_batch.expiry_date < CURRENT_DATE THEN
                RAISE EXCEPTION 'Batch % is expired', v_batch.id;
            END IF;

            IF (v_batch.quantity_remaining - v_batch.reserved_quantity) < (v_item->>'quantity')::INT THEN
                RAISE EXCEPTION 'Insufficient stock in batch %', v_batch.id;
            END IF;

            v_subtotal := (v_item->>'quantity')::INT * v_batch.selling_price_per_unit;
            v_total_amount := v_total_amount + v_subtotal;

            UPDATE public.batches
            SET reserved_quantity = reserved_quantity + (v_item->>'quantity')::INT
            WHERE id = v_batch.id;

            INSERT INTO public.prescription_items (
                prescription_id, drug_id, batch_id, quantity, unit_price, subtotal
            ) VALUES (
                v_prescription_id, v_batch.drug_id, v_batch.id, (v_item->>'quantity')::INT, v_batch.selling_price_per_unit, v_subtotal
            );
        END LOOP;

        UPDATE public.prescriptions
        SET total_amount = v_total_amount
        WHERE id = v_prescription_id;

        RETURN jsonb_build_object(
            'success', true,
            'prescription_id', v_prescription_id,
            'total_amount', v_total_amount
        );
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.pos_confirm_payment(p_prescription_id UUID, p_payment_method TEXT)
    RETURNS JSONB
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_user_id UUID;
        v_prescription RECORD;
        v_item RECORD;
        v_receipt_number TEXT;
        v_confirmed_at TIMESTAMP WITH TIME ZONE;
    BEGIN
        IF p_payment_method NOT IN ('cash', 'card', 'transfer', 'online') THEN
            RAISE EXCEPTION 'Invalid payment method';
        END IF;

        SELECT * INTO v_prescription 
        FROM public.prescriptions 
        WHERE id = p_prescription_id 
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Prescription not found';
        END IF;

        IF v_prescription.status != 'pending' THEN
            RAISE EXCEPTION 'Only pending prescriptions can be confirmed';
        END IF;

        v_receipt_number := 'RCPT-' || (extract(epoch from now())::bigint)::text || '-' || floor(random() * 1000)::text;
        v_confirmed_at := NOW();

        FOR v_item IN (SELECT * FROM public.prescription_items WHERE prescription_id = p_prescription_id ORDER BY batch_id)
        LOOP
            UPDATE public.batches
            SET 
                quantity_remaining = quantity_remaining - v_item.quantity,
                reserved_quantity = reserved_quantity - v_item.quantity
            WHERE id = v_item.batch_id 
              AND quantity_remaining >= v_item.quantity
              AND reserved_quantity >= v_item.quantity;
              
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Failed to deduct stock for batch %', v_item.batch_id;
            END IF;
        END LOOP;

        UPDATE public.prescriptions
        SET 
            status = 'completed',
            payment_method = p_payment_method::public.payment_method,
            receipt_number = v_receipt_number,
            confirmed_at = v_confirmed_at
        WHERE id = p_prescription_id;

        RETURN jsonb_build_object(
            'success', true,
            'receipt_number', v_receipt_number,
            'confirmed_at', v_confirmed_at
        );
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.confirm_sale(
        p_reservation_id UUID, 
        p_channel TEXT, 
        p_payment_ref TEXT
    )
    RETURNS UUID
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_reservation RECORD;
        v_item RECORD;
        v_prescription_id UUID;
        v_total_amount DECIMAL(10,2) := 0;
        v_receipt_number TEXT;
        v_user_id UUID;
        v_method TEXT;
    BEGIN
        IF p_payment_ref IS NOT NULL AND p_payment_ref NOT IN ('cash', 'card', 'transfer') THEN
            SELECT id INTO v_prescription_id FROM public.prescriptions WHERE payment_reference = p_payment_ref LIMIT 1;
            IF FOUND THEN
                RETURN v_prescription_id;
            END IF;
        END IF;

        IF p_payment_ref IN ('cash', 'card', 'transfer') THEN
            v_method := p_payment_ref;
        ELSIF p_channel = 'pos' THEN
            v_method := COALESCE(p_payment_ref, 'cash');
        ELSE
            v_method := 'transfer';
        END IF;

        SELECT * INTO v_reservation 
        FROM public.stock_reservations 
        WHERE id = p_reservation_id 
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Reservation not found';
        END IF;

        IF v_reservation.status != 'pending' THEN
            SELECT id INTO v_prescription_id FROM public.prescriptions WHERE payment_reference = p_reservation_id::text LIMIT 1;
            IF FOUND THEN
                RETURN v_prescription_id;
            END IF;
            RAISE EXCEPTION 'Reservation is no longer pending (current status: %)', v_reservation.status;
        END IF;

        FOR v_item IN SELECT * FROM public.stock_reservation_items WHERE reservation_id = p_reservation_id
        LOOP
            UPDATE public.batches
            SET 
                quantity_remaining = quantity_remaining - v_item.quantity,
                reserved_quantity = GREATEST(0, reserved_quantity - v_item.quantity)
            WHERE id = v_item.batch_id;
            
            v_total_amount := v_total_amount + (v_item.quantity * v_item.unit_price);
        END LOOP;

        v_user_id := COALESCE(
            v_reservation.created_by,
            (SELECT id FROM public.app_users WHERE role = 'admin' LIMIT 1),
            'b8e1e0c8-7201-43c1-8c34-04cb732fa434'::UUID
        );

        v_receipt_number := 'RCPT-' || (extract(epoch from now())::bigint)::text || '-' || floor(random() * 1000)::text;
        
        INSERT INTO public.prescriptions (
            status, 
            total_amount, 
            payment_method, 
            receipt_number, 
            created_by,
            created_at, 
            confirmed_at,
            payment_reference
        ) VALUES (
            'completed',
            v_total_amount,
            v_method::public.payment_method, 
            v_receipt_number,
            v_user_id,
            NOW(),
            NOW(),
            COALESCE(p_payment_ref, p_reservation_id::text)
        ) RETURNING id INTO v_prescription_id;

        INSERT INTO public.prescription_items (
            prescription_id, drug_id, batch_id, quantity, unit_price, subtotal
        )
        SELECT 
            v_prescription_id, 
            drug_id, 
            batch_id, 
            quantity, 
            unit_price, 
            (quantity * unit_price)
        FROM public.stock_reservation_items
        WHERE reservation_id = p_reservation_id;

        UPDATE public.stock_reservations
        SET status = 'confirmed'
        WHERE id = p_reservation_id;

        RETURN v_prescription_id;
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.pos_cancel_prescription(p_prescription_id UUID)
    RETURNS BOOLEAN
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_prescription RECORD;
        v_item RECORD;
    BEGIN
        SELECT * INTO v_prescription 
        FROM public.prescriptions 
        WHERE id = p_prescription_id 
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Prescription not found';
        END IF;

        IF v_prescription.status != 'pending' THEN
            RAISE EXCEPTION 'Only pending prescriptions can be cancelled';
        END IF;

        FOR v_item IN (SELECT * FROM public.prescription_items WHERE prescription_id = p_prescription_id ORDER BY batch_id)
        LOOP
            UPDATE public.batches
            SET reserved_quantity = reserved_quantity - v_item.quantity
            WHERE id = v_item.batch_id
              AND reserved_quantity >= v_item.quantity;
        END LOOP;

        UPDATE public.prescriptions
        SET status = 'cancelled'
        WHERE id = p_prescription_id;

        RETURN TRUE;
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.reserve_stock(p_items JSONB, p_source TEXT)
    RETURNS UUID
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_reservation_id UUID;
        v_item JSONB;
        v_batch RECORD;
        v_remaining_to_allocate INT;
        v_allocated_qty INT;
        v_total_qty INT := 0;
    BEGIN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
        LOOP
            v_total_qty := v_total_qty + (v_item->>'quantity')::INT;
        END LOOP;

        INSERT INTO public.stock_reservations (source) VALUES (p_source)
        RETURNING id INTO v_reservation_id;

        FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
        LOOP
            v_remaining_to_allocate := (v_item->>'quantity')::INT;
            
            IF v_remaining_to_allocate <= 0 THEN
                RAISE EXCEPTION 'Quantity must be positive';
            END IF;

            FOR v_batch IN 
                SELECT * FROM public.batches 
                WHERE drug_id = (v_item->>'drug_id')::UUID 
                  AND (quantity_remaining - reserved_quantity) > 0 
                  AND expiry_date >= CURRENT_DATE
                ORDER BY expiry_date ASC, id ASC
                FOR UPDATE
            LOOP
                IF v_remaining_to_allocate <= 0 THEN
                    EXIT;
                END IF;

                v_allocated_qty := LEAST(v_remaining_to_allocate, v_batch.quantity_remaining - v_batch.reserved_quantity);
                
                UPDATE public.batches 
                SET reserved_quantity = reserved_quantity + v_allocated_qty
                WHERE id = v_batch.id;

                INSERT INTO public.stock_reservation_items (
                    reservation_id, drug_id, batch_id, quantity, unit_price
                ) VALUES (
                    v_reservation_id, 
                    (v_item->>'drug_id')::UUID, 
                    v_batch.id, 
                    v_allocated_qty, 
                    COALESCE((v_item->>'unit_price')::DECIMAL, v_batch.selling_price_per_unit)
                );

                v_remaining_to_allocate := v_remaining_to_allocate - v_allocated_qty;
            END LOOP;

            IF v_remaining_to_allocate > 0 THEN
                RAISE EXCEPTION 'Insufficient stock for drug %', v_item->>'drug_id';
            END IF;
        END LOOP;

        RETURN v_reservation_id;
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.release_hold(p_reservation_id UUID)
    RETURNS VOID
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_item RECORD;
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.stock_reservations WHERE id = p_reservation_id AND status = 'pending' FOR UPDATE) THEN
            RETURN;
        END IF;

        FOR v_item IN SELECT * FROM public.stock_reservation_items WHERE reservation_id = p_reservation_id
        LOOP
            UPDATE public.batches
            SET reserved_quantity = GREATEST(reserved_quantity - v_item.quantity, 0)
            WHERE id = v_item.batch_id;
        END LOOP;

        UPDATE public.stock_reservations
        SET status = 'cancelled'
        WHERE id = p_reservation_id;
    END;
    $$;

    CREATE OR REPLACE FUNCTION public.complete_otc_order(p_order_id UUID, p_user_id UUID DEFAULT NULL)
    RETURNS UUID
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_order RECORD;
        v_item JSONB;
        v_batch RECORD;
        v_drug_id UUID;
        v_req_qty INT;
        v_remaining INT;
        v_alloc INT;
        v_unit_price DECIMAL(10,2);
        v_prescription_id UUID;
        v_receipt_number TEXT;
        v_admin_id UUID;
    BEGIN
        SELECT * INTO v_order 
        FROM public.otc_orders 
        WHERE id = p_order_id 
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'OTC Order % not found', p_order_id;
        END IF;

        SELECT id INTO v_prescription_id 
        FROM public.prescriptions 
        WHERE payment_reference = COALESCE(v_order.payment_reference, 'ORDER-' || v_order.id::text)
           OR (v_order.receipt_number IS NOT NULL AND receipt_number = v_order.receipt_number)
        LIMIT 1;

        IF v_prescription_id IS NOT NULL THEN
            UPDATE public.otc_orders
            SET order_status = 'completed', payment_status = 'paid'
            WHERE id = p_order_id;
            RETURN v_prescription_id;
        END IF;

        SELECT id INTO v_admin_id FROM public.app_users WHERE role = 'admin' LIMIT 1;

        v_receipt_number := COALESCE(
            v_order.receipt_number, 
            'RCPT-' || (extract(epoch from now())::bigint)::text || '-' || floor(random() * 1000)::text
        );

        INSERT INTO public.prescriptions (
            status, 
            total_amount, 
            payment_method, 
            receipt_number, 
            created_by, 
            created_at, 
            confirmed_at,
            payment_reference
        ) VALUES (
            'completed',
            v_order.total_amount,
            'online'::public.payment_method,
            v_receipt_number,
            COALESCE(p_user_id, v_admin_id),
            v_order.created_at,
            NOW(),
            COALESCE(v_order.payment_reference, 'ORDER-' || v_order.id::text)
        ) RETURNING id INTO v_prescription_id;

        FOR v_item IN SELECT * FROM jsonb_array_elements(v_order.line_items)
        LOOP
            v_drug_id := (v_item->>'drug_id')::UUID;
            v_req_qty := (v_item->>'quantity')::INT;
            v_unit_price := COALESCE((v_item->>'unit_price')::DECIMAL, 0);
            v_remaining := v_req_qty;

            IF v_remaining <= 0 THEN
                CONTINUE;
            END IF;

            FOR v_batch IN 
                SELECT * FROM public.batches 
                WHERE drug_id = v_drug_id 
                  AND quantity_remaining > 0 
                  AND expiry_date >= CURRENT_DATE
                ORDER BY expiry_date ASC
                FOR UPDATE
            LOOP
                IF v_remaining <= 0 THEN
                    EXIT;
                END IF;

                v_alloc := LEAST(v_remaining, v_batch.quantity_remaining);

                UPDATE public.batches
                SET 
                    quantity_remaining = quantity_remaining - v_alloc,
                    reserved_quantity = GREATEST(reserved_quantity - v_alloc, 0)
                WHERE id = v_batch.id;

                INSERT INTO public.prescription_items (
                    prescription_id, drug_id, batch_id, quantity, unit_price, subtotal
                ) VALUES (
                    v_prescription_id,
                    v_drug_id,
                    v_batch.id,
                    v_alloc,
                    CASE WHEN v_unit_price > 0 THEN v_unit_price ELSE v_batch.selling_price_per_unit END,
                    (v_alloc * CASE WHEN v_unit_price > 0 THEN v_unit_price ELSE v_batch.selling_price_per_unit END)
                );

                v_remaining := v_remaining - v_alloc;
            END LOOP;
        END LOOP;

        UPDATE public.otc_orders
        SET 
            order_status = 'completed',
            payment_status = 'paid',
            receipt_number = v_receipt_number,
            updated_at = NOW()
        WHERE id = p_order_id;

        RETURN v_prescription_id;
    END;
    $$;
  `)

  // 6. Ensure default admin user in app_users
  console.log('6. Seeding initial admin and sample catalog data...')
  const adminId = 'b8e1e0c8-7201-43c1-8c34-04cb732fa434'
  await client.query(`
    INSERT INTO public.app_users (id, role, is_active, whatsapp_number)
    VALUES ('${adminId}', 'admin', true, '+2348104731632')
    ON CONFLICT (id) DO UPDATE SET role = 'admin', is_active = true;
  `)

  // 7. Seed sample drugs if table is empty
  const drugsCountRes = await client.query('SELECT count(*) FROM public.drugs')
  if (parseInt(drugsCountRes.rows[0].count) === 0) {
    console.log('Seeding initial pharmacy catalog and batches...')
    const drugInsert = await client.query(`
      INSERT INTO public.drugs (name, dose, nafdac_number, category, manufacturer, form, unit_type, pack_size, low_stock_threshold, expiry_warning_days)
      VALUES 
        ('Paracetamol', '500mg', 'A4-1234', 'Analgesic', 'Emzor', 'Tablet', 'countable', 20, 50, 90),
        ('Amoxicillin', '500mg', 'B2-5678', 'Antibiotic', 'GlaxoSmithKline', 'Capsule', 'countable', 10, 30, 90),
        ('Cough Syrup', '100ml', 'C1-9012', 'Respiratory', 'Benylin', 'Syrup', 'whole', NULL, 15, 60),
        ('Ibuprofen', '400mg', 'A4-4321', 'Analgesic', 'Pfizer', 'Tablet', 'countable', 20, 40, 90),
        ('Vitamin C', '1000mg', 'V1-1111', 'Supplement', 'Nature Made', 'Tablet', 'countable', 30, 25, 90)
      RETURNING id, name;
    `)

    for (const d of drugInsert.rows) {
      await client.query(`
        INSERT INTO public.batches (drug_id, batch_number, quantity_received, quantity_remaining, cost_price_per_unit, selling_price_per_unit, expiry_date, received_by)
        VALUES 
          ('${d.id}', 'BATCH-${d.name.slice(0, 3).toUpperCase()}-01', 200, 200, 50.00, 100.00, NOW() + INTERVAL '18 months', '${adminId}');
      `)

      await client.query(`
        INSERT INTO public.otc_listings (drug_id, listed, description_override, price_override)
        VALUES ('${d.id}', true, 'High quality ${d.name} for everyday wellness.', 100.00);
      `)
    }
  }

  console.log('✅ Migration to Neon Lakebase Postgres completed successfully!')
  await client.end()
}

run().catch((err) => {
  console.error('Migration failed:', err)
  client.end()
  process.exit(1)
})
