export interface Configuracion {
  puerto: number;
  corsOrigenes: string[];
  vencimientoAutomatico: boolean;
  recordatoriosAutomaticos: boolean;
  firebase: {
    projectId?: string;
    clientEmail?: string;
    privateKey?: string;
  };
  supabase: {
    url?: string;
    serviceRoleKey?: string;
    storageBucket?: string;
  };
  // Llave de Google Maps Static API para el mapa del negocio (Servia_BE#119, T18).
  googleMapsStatic: {
    apiKey?: string;
  };
  // Llave de Google Places API (New) para autocompletar el domicilio (Servia_BE#61).
  googlePlaces: {
    apiKey?: string;
  };
}

// Lee las variables de entorno (ver .env.example). Las de Firebase y Supabase
// pueden faltar en desarrollo: la API arranca igual y solo fallan los endpoints
// que las usan.
export default (): Configuracion => ({
  puerto: Number(process.env.PORT ?? 3000),
  // 5173 es el dev del panel; 4173 es el preview de la PWA instalable.
  corsOrigenes: (process.env.CORS_ORIGENES ?? 'http://localhost:5173,http://localhost:4173')
    .split(',')
    .map((origen) => origen.trim())
    .filter(Boolean),
  // Con VENCIMIENTO_AUTOMATICO=false la tarea programada no corre (MVP-25).
  vencimientoAutomatico: process.env.VENCIMIENTO_AUTOMATICO !== 'false',
  // Con RECORDATORIOS_AUTOMATICOS=false la tarea del recordatorio no corre (BE#112).
  recordatoriosAutomaticos: process.env.RECORDATORIOS_AUTOMATICOS !== 'false',
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || undefined,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL || undefined,
    // En el .env la llave va en una sola línea con "\n"; aquí se convierten en saltos reales.
    privateKey:
      process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
  },
  supabase: {
    url: process.env.SUPABASE_URL || undefined,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    storageBucket: process.env.SUPABASE_STORAGE_BUCKET || undefined,
  },
  // Puede faltar: la API arranca y solo las rutas del mapa responden 503.
  googleMapsStatic: {
    apiKey: process.env.GOOGLE_MAPS_STATIC_API_KEY?.trim() || undefined,
  },
  // Puede faltar: la API arranca y solo GET /lugares/autocompletar responde 503.
  googlePlaces: {
    apiKey: process.env.GOOGLE_PLACES_API_KEY?.trim() || undefined,
  },
});
