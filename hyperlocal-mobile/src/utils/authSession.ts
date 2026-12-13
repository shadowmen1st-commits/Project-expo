export function isTerminalAuthenticationFailure(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

export function getOAuthCallbackTokens(queryParams: Record<string, unknown>): {
  accessToken: string | undefined;
  refreshToken: string | undefined;
} {
  const firstString = (...values: unknown[]) =>
    values.find((value): value is string => typeof value === 'string' && value.trim().length > 0);

  return {
    accessToken: firstString(queryParams.token, queryParams.accessToken),
    refreshToken: firstString(queryParams.refreshToken),
  };
}
