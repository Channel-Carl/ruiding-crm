import { AppError } from './errors';

export const SAFE_MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export function assertOrigin(request: Request, allowedOrigin: string): void {
  if (!SAFE_MUTATING.has(request.method.toUpperCase())) {
    return;
  }
  const origin = request.headers.get('Origin');
  if (origin !== allowedOrigin) {
    throw new AppError('FORBIDDEN', '请求来源不被允许');
  }
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ?? '127.0.0.1';
}
