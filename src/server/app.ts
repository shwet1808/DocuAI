import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

import chatRouter from './routes/chatRoutes.js';

dotenv.config({ quiet: true });

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Routes
app.use('/api', chatRouter);

// Health check endpoint
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Global error handler
app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  const status = typeof err.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
  res.status(status).json({
    error: status === 500 ? 'Internal Server Error' : err.message,
    message: err.message,
  });
});

// Start server
const server = app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

// Safeguards for unhandled rejections and exceptions
process.on('uncaughtException', (error: Error) => {
  console.error('CRITICAL: Uncaught Exception:', error);
  // Gracefully close server before exiting
  server.close(() => {
    process.exit(1);
  });
});

process.on('unhandledRejection', (reason: unknown, promise: Promise<unknown>) => {
  console.error('CRITICAL: Unhandled Rejection at:', promise, 'reason:', reason);
});

export default app;
