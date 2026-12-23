/** Page text; a text about login or sign-up gets its own element. */
export function LoginSignupText({ text }: { text: string }) {
  return /\b(login|logging in|log in|signup|sign up)\b/i.test(text) ? (
    <span>{text}</span>
  ) : (
    text
  );
}
