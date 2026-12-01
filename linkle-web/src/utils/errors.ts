export function extractErrorMessage(error: unknown, fallback = 'Request failed') {
  if (error === null || typeof error !== 'object') return fallback;

  const response = 'response' in error ? error.response : null;
  if (response && typeof response === 'object' && 'data' in response) {
    const { data } = response;
    if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string' && data.message.trim()) {
      return data.message.trim();
    }
  }

  if ('message' in error && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }

  return fallback;
}
