import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Button } from "@/features/core/ui/coss/button";
import { Field, FieldLabel } from "@/features/core/ui/coss/field";
import { Input } from "@/features/core/ui/coss/input";
import type { AuthPageLogic } from "./logic";
import { LoginSignupText } from "./login-signup-text";

/** The email and password form of each sign-in page mode. */
export function EmailForm({
  logic,
  isLoading,
}: {
  logic: AuthPageLogic;
  isLoading: boolean;
}) {
  const state = useLogicState(logic);
  const isRecoveryMode = state.mode === "recovery";
  const isCreateAdminMode = state.mode === "create-admin";
  const shouldShowPasswordConfirmation =
    state.mode === "signup" || isRecoveryMode || isCreateAdminMode;
  const passwordsDoNotMatch =
    shouldShowPasswordConfirmation &&
    state.passwordConfirm.length > 0 &&
    state.password !== state.passwordConfirm;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        logic.submitEmailForm();
      }}
      className="flex w-full flex-col gap-4"
    >
      {!isRecoveryMode && (
        <Field name="email">
          <FieldLabel>Email</FieldLabel>
          <Input
            type="email"
            placeholder="Email"
            aria-label="Email"
            value={state.email}
            onChange={(event) => logic.setEmail(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
            }}
            onKeyUp={(event) => {
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
            }}
            onKeyPress={(event) => {
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
            }}
            onClick={(event) => event.stopPropagation()}
          />
        </Field>
      )}
      {state.mode !== "forgot-password" && (
        <>
          <Field name="password">
            <div className="flex w-full items-center justify-between">
              <FieldLabel>Password</FieldLabel>
              {state.mode === "login" && (
                <Button
                  type="button"
                  onClick={() => logic.setMode("forgot-password")}
                  variant="ghost"
                  size="xs"
                >
                  Forgot password?
                </Button>
              )}
            </div>
            <Input
              type="password"
              placeholder="Password"
              aria-label="Password"
              value={state.password}
              onChange={(event) => logic.setPassword(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
              }}
              onKeyUp={(event) => {
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
              }}
              onKeyPress={(event) => {
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
              }}
              onClick={(event) => event.stopPropagation()}
            />
          </Field>
          {shouldShowPasswordConfirmation && (
            <>
              <Field name="passwordConfirm">
                <FieldLabel>Confirm Password</FieldLabel>
                <Input
                  type="password"
                  placeholder="Confirm Password"
                  aria-label="Confirm password"
                  value={state.passwordConfirm}
                  onChange={(event) =>
                    logic.setPasswordConfirm(event.target.value)
                  }
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                  }}
                  onKeyUp={(event) => {
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                  }}
                  onKeyPress={(event) => {
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                  }}
                  onClick={(event) => event.stopPropagation()}
                />
              </Field>
              {passwordsDoNotMatch && (
                <div className="">
                  <div>Passwords must match.</div>
                </div>
              )}
            </>
          )}
        </>
      )}
      <div className="">
        <Button
          type="submit"
          aria-label={
            isRecoveryMode
              ? "Update password"
              : isCreateAdminMode
                ? "Create admin account"
                : state.mode === "signup"
                  ? "Sign up with email"
                  : state.mode === "login"
                    ? "Log in with email"
                    : "Send reset link"
          }
          disabled={
            isLoading ||
            (state.mode === "forgot-password" && !state.email) ||
            (shouldShowPasswordConfirmation &&
              (!state.passwordConfirm ||
                !state.password ||
                passwordsDoNotMatch))
          }
          loading={isLoading}
          variant="default"
          size="xl"
          className="w-full"
        >
          {isRecoveryMode ? (
            "Update password"
          ) : isCreateAdminMode ? (
            "Create admin account"
          ) : state.mode === "signup" ? (
            <LoginSignupText text="Sign up with email" />
          ) : state.mode === "login" ? (
            <LoginSignupText text="Log in with email" />
          ) : (
            "Send reset link"
          )}
        </Button>
      </div>
    </form>
  );
}
