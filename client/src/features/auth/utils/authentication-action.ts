import type { AuthOperationContext } from "./operation-context";

/** Captures a failed sign-in or account security step and throws it again. */
export async function authenticationAction<T>(
  { errorHandling }: Pick<AuthOperationContext, "errorHandling">,
  context: string,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    errorHandling.captureError(error, {
      context,
      errorClass: "red",
    });
    throw error;
  }
}
