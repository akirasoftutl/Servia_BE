export interface Configuracion {
  puerto: number;
  corsOrigenes: string[];
  firebase: {
    projectId?: string;
    clientEmail?: string;
    privateKey?: string;
  };
}

// Lee las variables de entorno (ver .env.example). Las de Firebase pueden faltar
// en desarrollo: la API arranca igual y solo fallan los endpoints que las usan.
export default (): Configuracion => ({
  puerto: Number(process.env.PORT ?? 3000),
  corsOrigenes: (
    process.env.CORS_ORIGENES ?? 'http://localhost:5173,http://localhost:4173'
  )
    .split(',')
    .map((origen) => origen.trim())
    .filter(Boolean),
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || undefined,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL || undefined,
    // En el .env la llave va en una sola línea con "\n"; aquí se convierten en saltos reales.
    privateKey:
      process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
  },
});
