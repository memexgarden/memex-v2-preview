const PASSWORD_CONFIRM_REQUIRED_ERROR = "Please confirm your password.";
const PASSWORD_MISMATCH_ERROR = "Passwords do not match.";
const ADMIN_PASSWORD_MIN_LENGTH = 12;
const ADMIN_PASSWORD_LENGTH_ERROR = `Use at least ${ADMIN_PASSWORD_MIN_LENGTH} characters.`;

export function getPasswordValidationError(form: {
  mode: string;
  password: string;
  passwordConfirm: string;
}): string | null {
  if (
    form.mode !== "signup" &&
    form.mode !== "recovery" &&
    form.mode !== "create-admin"
  ) {
    return null;
  }

  if (
    form.mode === "create-admin" &&
    form.password.length < ADMIN_PASSWORD_MIN_LENGTH
  ) {
    return ADMIN_PASSWORD_LENGTH_ERROR;
  }

  if (!form.passwordConfirm) {
    return PASSWORD_CONFIRM_REQUIRED_ERROR;
  }

  if (form.password !== form.passwordConfirm) {
    return PASSWORD_MISMATCH_ERROR;
  }

  return null;
}

export function isPasswordConfirmationError(error: string | null): boolean {
  return (
    error === PASSWORD_CONFIRM_REQUIRED_ERROR ||
    error === PASSWORD_MISMATCH_ERROR ||
    error === ADMIN_PASSWORD_LENGTH_ERROR
  );
}
