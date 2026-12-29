/* Settings baked in at build time. The Supabase anon key is a public
   client key by design; row level security on the tables is what guards
   the data. Leave blank to run the app on the phone alone. */
window.APP_CONFIG = {
  supabaseUrl: '',
  supabaseKey: '',
  staff: ''
};
