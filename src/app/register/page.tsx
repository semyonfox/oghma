"use client";

import { userMessage } from "@/lib/user-message";
import { type FormEvent, useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { getProviders, signIn } from "next-auth/react";
import { register, getErrorMessage } from "@/lib/api-client";
import {
  getPasswordRequirements,
  validateAuthCredentials,
} from "@/lib/auth/credentials";
import { Alert } from "@/components/alert";
import Link from "next/link";
import AuthBrandLink from "@/components/auth/auth-brand-link";
import OAuthButtons from "@/components/auth/oauth-buttons";
import {
  authColumnClass,
  authErrorTextClass,
  authInputClass,
  authLabelClass,
  authLinkClass,
  authPageClass,
  authPrimaryButtonClass,
  authSuccessTextClass,
  authTitleClass,
} from "@/components/auth/auth-styles";
import useI18n from "@/lib/notes/hooks/use-i18n";
import AuthShowcase from "@/components/auth/auth-showcase";
import {
  reportTelemetry,
} from "@/lib/marketing/client";
import {
  buildOAuthSignInOptions,
  isOAuthProviderConfigured,
} from "@/lib/auth/oauth-client";
import { postNativeOAuth, useNativeAppBridge, type NativeOAuthProvider } from "@/lib/native-app";

export default function RegisterPage() {
  const nativeAppBridge = useNativeAppBridge();
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [pwd, setPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [errMsg, setErrMsg] = useState("");
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const [loading, setLoading] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<Awaited<ReturnType<typeof getProviders>>>(null);
  const [agentClaimToken, setAgentClaimToken] = useState("");
  const [agentUserCode, setAgentUserCode] = useState("");
  const errRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const passwordRequirements = getPasswordRequirements(pwd);
  const credentialErrors = validateAuthCredentials(email, pwd, true).errors;
  const emailError = showFieldErrors ? credentialErrors.email : undefined;
  const passwordError = showFieldErrors
    ? pwd.trim()
      ? passwordRequirements.find((requirement) => !requirement.met)?.error
      : "Enter your password"
    : undefined;
  const confirmError = showFieldErrors
    ? !confirmPwd
      ? "Confirm your password"
      : pwd !== confirmPwd
        ? "Passwords do not match"
        : undefined
    : undefined;

  useEffect(() => {
    let mounted = true;

    getProviders()
      .then((providers) => {
        if (mounted) setOauthProviders(providers);
      })
      .catch(() => {
        if (mounted) setOauthProviders(null);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const claimToken = params.get("agent_claim_token") || "";
    setAgentClaimToken(claimToken);

    if (claimToken && params.get("agent_oauth") === "complete") {
      const storageKey = `agent-registration-code:${claimToken}`;
      const userCode = window.sessionStorage.getItem(storageKey) || "";
      if (!/^\d{6}$/.test(userCode)) {
        setErrMsg(t("Enter the six-digit agent registration code and try OAuth again."));
        return;
      }

      setLoading(true);
      fetch("/agent/identity/claim/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claim_token: claimToken,
          user_code: userCode,
        }),
      })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "OAuth claim failed");
          window.sessionStorage.removeItem(storageKey);
          router.replace("/notes");
        })
        .catch((error: unknown) => setErrMsg(userMessage(error, t("Something went wrong"))))
        .finally(() => setLoading(false));
    }
  }, [router, t]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrMsg("");
    setShowFieldErrors(true);

    if (
      credentialErrors.email ||
      credentialErrors.password ||
      !confirmPwd ||
      pwd !== confirmPwd
    ) {
      reportTelemetry({ kind: "error", name: "validation_failed", route: "onboarding" });
      return;
    }

    setLoading(true);

    const run = async () => {
      await register(
        email,
        pwd,
        agentClaimToken
          ? { agentClaimToken, agentUserCode }
          : undefined,
      );
      reportTelemetry({ kind: "count", name: "action_completed", route: "onboarding" });
      // the response is the same whether or not the address was free, so always
      // continue to verification; an existing owner can resend from there
      const destination = `/verify-email?${new URLSearchParams({ email })}`;
      router.replace(destination);
      setTimeout(() => {
        window.location.href = destination;
      }, 1000);
    };
    await run()
      .catch((err: unknown) => {
        reportTelemetry({ kind: "error", name: "request_failed", route: "onboarding" });
        const message = getErrorMessage(err);
        setErrMsg(message === "Invalid, expired, or incomplete agent registration claim"
          ? t("Start registration again from the app that gave you the code.")
          : t(message));
        setPwd("");
        setConfirmPwd("");
        setShowFieldErrors(false);
        errRef.current?.focus();
        setLoading(false);
      });
  };

  const handleSocialSignUp = (provider: NativeOAuthProvider) => {
    if (
      oauthProviders &&
      !isOAuthProviderConfigured(provider, oauthProviders)
    ) {

      setErrMsg(t("This sign-in provider is not configured right now"));
      return;
    }

    if (agentClaimToken && !/^\d{6}$/.test(agentUserCode)) {
      setErrMsg(t("Enter the six-digit agent registration code first."));
      errRef.current?.focus();
      return;
    }

    const callbackUrl = agentClaimToken
      ? `/register?agent_claim_token=${encodeURIComponent(agentClaimToken)}&agent_oauth=complete`
      : "/notes";
    if (agentClaimToken) {
      window.sessionStorage.setItem(
        `agent-registration-code:${agentClaimToken}`,
        agentUserCode,
      );
    }
    if (agentClaimToken || !postNativeOAuth(provider)) {
      signIn(provider, buildOAuthSignInOptions(callbackUrl));
    }
  };

  const isProviderDisabled = (provider: string) =>
    oauthProviders !== null &&
    !isOAuthProviderConfigured(provider, oauthProviders);

  return (
    <div className="flex min-h-dvh bg-background">
      <div className={`${authPageClass} flex-1`}>
        <div className={authColumnClass}>
          <AuthBrandLink inNativeApp={Boolean(nativeAppBridge)} />
          <h1 className={`mt-10 ${authTitleClass}`}>
            {t("Create your account")}
          </h1>
        </div>

        <div className={`mt-8 ${authColumnClass}`}>
          <div>
            <form
              onSubmit={handleSubmit}
              noValidate
              method="POST"
              className="space-y-5"
            >
              {errMsg && (
                <div ref={errRef}>
                  <Alert
                    variant="error"
                    title={t("Registration failed")}
                    description={errMsg}
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="email"
                  className={authLabelClass}
                >
                  {t("Email address")}
                </label>
                <div className="mt-1.5">
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={Boolean(emailError)}
                    aria-describedby={emailError ? "email-error" : undefined}
                    className={authInputClass}
                  />
                </div>
                {emailError && (
                  <p id="email-error" role="alert" className={`mt-1 text-xs ${authErrorTextClass}`}>
                    {t(emailError)}
                  </p>
                )}
              </div>

              {agentClaimToken && (
                <div>
                  <label
                    htmlFor="agent-user-code"
                    className={authLabelClass}
                  >
                    {t("Agent registration code")}
                  </label>
                  <div className="mt-1.5">
                    <input
                      id="agent-user-code"
                      name="agent-user-code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      required
                      value={agentUserCode}
                      onChange={(e) =>
                        setAgentUserCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                      }
                      className={authInputClass}
                    />
                  </div>
                  <p className="mt-1 text-xs text-text-tertiary">
                    {t("Enter the six-digit code shown by the agent that started this registration.")}
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="password"
                  className={authLabelClass}
                >
                  {t("Password")}
                </label>
                <div className="mt-1.5">
                  <input
                    id="password"
                    name="password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={pwd}
                    onChange={(e) => setPwd(e.target.value)}
                    aria-invalid={Boolean(passwordError)}
                    aria-describedby={`password-requirements${passwordError ? " password-error" : ""}`}
                    className={authInputClass}
                  />
                </div>
                {passwordError && (
                  <p id="password-error" role="alert" className={`mt-2 text-xs ${authErrorTextClass}`}>
                    {t(passwordError)}
                  </p>
                )}
                <ul id="password-requirements" className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                  {passwordRequirements.map((requirement) => (
                    <li
                      key={requirement.id}
                      className={
                        requirement.met
                          ? authSuccessTextClass
                          : showFieldErrors
                            ? authErrorTextClass
                            : "text-text-tertiary"
                      }
                    >
                      <span aria-hidden="true" className="mr-1.5">
                        {requirement.met ? "✓" : "○"}
                      </span>
                      {t(requirement.label)}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <label
                  htmlFor="confirm-password"
                  className={authLabelClass}
                >
                  {t("Confirm password")}
                </label>
                <div className="mt-1.5">
                  <input
                    id="confirm-password"
                    name="confirm-password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    aria-invalid={Boolean(confirmError)}
                    aria-describedby={confirmError ? "confirm-password-error" : undefined}
                    className={authInputClass}
                  />
                </div>
                {confirmError && (
                  <p id="confirm-password-error" role="alert" className={`mt-1 text-xs ${authErrorTextClass}`}>
                    {t(confirmError)}
                  </p>
                )}
              </div>

              <div>
                <button
                  type="submit"
                  disabled={loading}
                  className={authPrimaryButtonClass}
                >
                  {loading ? t("Creating account...") : t("Create account")}
                </button>
              </div>
            </form>

            <div>
              <div className="mt-6 flex items-center gap-x-4">
                <div className="w-full flex-1 border-t border-border" />
                <p className="text-xs/6 font-medium text-nowrap text-text-tertiary">
                  {t("Or sign up with")}
                </p>
                <div className="w-full flex-1 border-t border-border" />
              </div>

              <OAuthButtons isDisabled={isProviderDisabled} onSelect={handleSocialSignUp} />
            </div>
          </div>

          <p className="mt-8 text-center text-sm/6 text-text-secondary">
            {t("Already have an account?")}{" "}
            <Link
              href="/login"
              className={authLinkClass}
            >
              {t("Sign in")}
            </Link>
          </p>
        </div>
      </div>
      {!nativeAppBridge && <AuthShowcase />}
    </div>
  );
}
