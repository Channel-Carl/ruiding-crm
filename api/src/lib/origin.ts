import { AppError } from './errors';

export const SAFE_MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export function assertOrigin(request: Request, allowedOrigin: string): void {
  if (!SAFE_MUTATING.has(request.method.toUpperCase())) {
    return;
  }
  const origin = request.headers.get('Origin');
  if (!origin) {
    throw new AppError(
      'FORBIDDEN',
      '当前页面打开方式不被允许。请用浏览器直接打开系统网址后再操作，不要用本地文件或其他网站提交。',
    );
  }
  const requestOrigin = new URL(request.url).origin;
  if (origin !== allowedOrigin && origin !== requestOrigin) {
    throw new AppError(
      'FORBIDDEN',
      '当前页面打开方式不被允许。请用浏览器直接打开系统网址后再操作，不要用本地文件或其他网站提交。',
    );
  }
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ?? '127.0.0.1';
}
