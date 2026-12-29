CREATE OR REPLACE FUNCTION public.create_electricity_reservation(
    p_user_id UUID,
    p_provider TEXT,
    p_phone_number TEXT,
    p_meter_number TEXT,
    p_plan_code TEXT,
    p_plan_label TEXT,
    p_amount_kobo BIGINT,
    p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
    v_wallet public.wallets%ROWTYPE;
    v_transaction public.vtu_transactions%ROWTYPE;
    v_reservation public.wallet_reservations%ROWTYPE;
    v_held_kobo BIGINT;
    v_available_kobo BIGINT;
BEGIN
    IF upper(p_provider) NOT IN ('AEDC', 'IKEDC', 'KEDCO', 'PHED', 'JED')
       OR p_phone_number !~ '^0[0-9]{10}$'
       OR p_meter_number !~ '^[0-9]{8,14}$'
       OR p_plan_code !~ '^[0-9]+:(prepaid|postpaid)$'
       OR p_plan_label NOT IN ('Prepaid electricity', 'Postpaid electricity')
       OR p_amount_kobo < 5000
       OR p_amount_kobo > 10000000 THEN
        RAISE EXCEPTION 'Invalid electricity purchase';
    END IF;
    IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) = 0 THEN
        RAISE EXCEPTION 'Idempotency key is required';
    END IF;

    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE user_id = p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet not found';
    END IF;

    SELECT * INTO v_transaction
    FROM public.vtu_transactions
    WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
    FOR UPDATE;
    IF FOUND THEN
        IF v_transaction.transaction_type <> 'electricity' THEN
            RAISE EXCEPTION 'Idempotency key belongs to another transaction type';
        END IF;
        SELECT * INTO v_reservation
        FROM public.wallet_reservations
        WHERE transaction_id = v_transaction.id;
        RETURN jsonb_build_object(
            'status', 'already_exists',
            'transaction_id', v_transaction.id,
            'transaction_status', v_transaction.status,
            'reservation_status', v_reservation.status,
            'provider_reference', v_transaction.provider_reference
        );
    END IF;

    SELECT coalesce(sum(amount_kobo), 0) INTO v_held_kobo
    FROM public.wallet_reservations
    WHERE wallet_id = v_wallet.id AND status = 'held';
    v_available_kobo := v_wallet.balance_kobo - v_held_kobo;
    IF v_available_kobo < p_amount_kobo THEN
        RAISE EXCEPTION 'Insufficient wallet balance';
    END IF;

    INSERT INTO public.vtu_transactions (
        user_id, transaction_type, network, service_provider, phone_number,
        account_number, amount_kobo, status, provider, attempt_count,
        idempotency_key, metadata
    )
    VALUES (
        p_user_id, 'electricity', upper(p_provider), 'vtugate', p_phone_number,
        p_meter_number, p_amount_kobo, 'processing', 'vtugate', 1,
        p_idempotency_key,
        jsonb_build_object(
            'plan_code', p_plan_code,
            'plan_label', p_plan_label,
            'meter_number', p_meter_number,
            'source', 'web'
        )
    )
    RETURNING * INTO v_transaction;

    INSERT INTO public.wallet_reservations (
        user_id, wallet_id, transaction_id, amount_kobo, status
    )
    VALUES (
        p_user_id, v_wallet.id, v_transaction.id, p_amount_kobo, 'held'
    )
    RETURNING * INTO v_reservation;

    RETURN jsonb_build_object(
        'status', 'created',
        'transaction_id', v_transaction.id,
        'reservation_id', v_reservation.id,
        'amount_kobo', p_amount_kobo,
        'available_balance_kobo', v_available_kobo
    );
END;
$function$;
