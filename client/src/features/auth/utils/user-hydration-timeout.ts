const USER_HYDRATION_TIMEOUT_MS = 15000;

export async function withUserHydrationTimeout<T>(
  operation: Promise<T>,
  description: string,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(
            new Error(
              `${description} timed out after ${USER_HYDRATION_TIMEOUT_MS}ms`,
            ),
          );
        }, USER_HYDRATION_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId != null) {
      clearTimeout(timeoutId);
    }
  }
}
