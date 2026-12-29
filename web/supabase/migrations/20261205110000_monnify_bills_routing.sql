INSERT INTO public.admin_system_settings (id, settings)
VALUES (
  TRUE,
  jsonb_build_object(
    'airtimeProviderPrimary', 'ALRAHUZDATA',
    'dataProviderPrimary', 'ALRAHUZDATA',
    'electricityProviderPrimary', 'VTUGATE',
    'cableProviderPrimary', 'VTUGATE',
    'educationProviderPrimary', 'ALRAHUZDATA'
  )
)
ON CONFLICT (id) DO UPDATE
SET settings = jsonb_build_object(
  'airtimeProviderPrimary', 'ALRAHUZDATA',
  'dataProviderPrimary', 'ALRAHUZDATA',
  'electricityProviderPrimary', 'VTUGATE',
  'cableProviderPrimary', 'VTUGATE',
  'educationProviderPrimary', 'ALRAHUZDATA'
) || public.admin_system_settings.settings;
