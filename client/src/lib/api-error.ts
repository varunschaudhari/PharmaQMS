import { isAxiosError } from 'axios';

// Extracts the { error: { code, message } } shape produced by the server's AllExceptionsFilter.
export function extractErrorMessage(error: unknown): string | undefined {
  if (isAxiosError(error)) {
    return (error.response?.data as { error?: { message?: string } } | undefined)?.error?.message;
  }
  return undefined;
}

// The stable machine-readable error code (shared ErrorCode enum) from the same response shape.
export function extractErrorCode(error: unknown): string | undefined {
  const code = (error as { response?: { data?: { error?: { code?: unknown } } } } | null)?.response?.data?.error?.code;
  return typeof code === 'string' ? code : undefined;
}
