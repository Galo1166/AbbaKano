INSERT INTO public.admin_system_settings (id, settings)
VALUES (
    TRUE,
    jsonb_build_object(
        'airtimeProviderPrimary', 'ALRAHUZDATA',
        'dataProviderPrimary', 'ALRAHUZDATA',
        'electricityProviderPrimary', 'VTUGATE',
        'cableProviderPrimary', 'VTUGATE'
    )
)
ON CONFLICT (id) DO UPDATE
SET settings = EXCLUDED.settings || public.admin_system_settings.settings,
    updated_at = now();
