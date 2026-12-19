// Codes the web and the mobile rely on. The message is only for people to read
// and can change freely; a code cannot, because installed apps compare it.
export type ErrorCode =
  | "RECORD_VERSION_CONFLICT"
  | "ALREADY_REGISTERED"
  | "WRONG_PASSWORD";

export const fail = (status: number, message: string, code?: ErrorCode) =>
  Object.assign(Error(message), { status, ...(code && { code }) });

export const versionConflict = () =>
  fail(
    409,
    "Conflito: existe uma edição mais recente no servidor. Seus dados locais foram preservados.",
    "RECORD_VERSION_CONFLICT",
  );
