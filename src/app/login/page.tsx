"use client";

import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getProviders, signIn } from "next-auth/react";
import { getErrorMessage, login } from "@/lib/api-client";
import { Alert } from "@/components/alert";
import Link from "next/link";
import AuthBrandLink from "@/components/auth/auth-brand-link";
import OAuthButtons from "@/components/auth/oauth-buttons";
import {
  authCheckboxClass,
  authColumnClass,
  authErrorTextClass,
  authInputClass,
  authLabelClass,
  authLinkClass,
  authPageClass,
  authPrimaryButtonClass,
  authTitleClass,
} from "@/components/auth/auth-styles";
import useI18n from "@/lib/notes/hooks/use-i18n";
import AuthShowcase from "@/components/auth/auth-showcase";
import { validateAuthCredentials } from "@/lib/auth/credentials";
import { authReturnPath } from "@/lib/auth/return-path";
import {
  buildOAuthSignInOptions,
  isOAuthProviderConfigured,
} from "@/lib/auth/oauth-client";
import {
  getNativeAppBridge,
  postNativeOAuth,
  postNativeUpdates,
  type NativeOAuthProvider,
  useNativeAppBridge,
} from "@/lib/native-app";

type SignInError =
  | { kind: "credentials" }
  | { kind: "message"; message: string };

export default function LoginPage() {
  const { t } = useI18n();
  const userRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const providerStatusRef = useRef<HTMLParagraphElement>(null);
  const errRef = useRef<HTMLDivElement>(null);
  const redirectFallbackRef = useRef<number | null>(null);
  const router = useRouter();
  const nativeAppBridge = useNativeAppBridge();

  const [email, setEmail] = useState("");
  const [pwd, setPwd] = useState("");
  const [signInError, setSignInError] = useState<SignInError | null>(null);
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<Awaited<ReturnType<typeof getProviders>>>(null);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [providersAttempt, setProvidersAttempt] = useState(0);

  const { errors } = validateAuthCredentials(email, pwd);
  const emailError = showFieldErrors ? errors.email : undefined;
  const passwordError = showFieldErrors ? errors.password : undefined;

  useEffect(() => {
    if (signInError) errRef.current?.focus();
  }, [signInError]);

  // auth redirect is handled by middleware — no client-side check needed

  useEffect(() => {
    if (!getNativeAppBridge()) userRef.current?.focus();
    return () => {
      if (redirectFallbackRef.current !== null) {
        window.clearTimeout(redirectFallbackRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    getProviders()
      .then((providers) => {
        if (mounted) setOauthProviders(providers);
      })
      .catch(() => {
        if (mounted) setOauthProviders(null);
      })
      .finally(() => {
        if (mounted) setProvidersLoaded(true);
      });

    return () => {
      mounted = false;
    };
  }, [providersAttempt]);

  const handleEmailChange = (e: ChangeEvent<HTMLInputElement>) => {
    setEmail(e.target.value);
    setSignInError(null);
  };

  const handlePasswordChange = (e: ChangeEvent<HTMLInputElement>) => {
    setPwd(e.target.value);
    setSignInError(null);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;
    setSignInError(null);
    if (errors.email || errors.password) {
      setShowFieldErrors(true);
      (errors.email ? userRef : passwordRef).current?.focus();
      return;
    }
    setShowFieldErrors(false);
    setLoading(true);
    try {
      const destination = authReturnPath(new URLSearchParams(window.location.search).get("next"));
      await login(email, pwd, rememberMe);

      // fall back to hard navigation if the client router stalls on sign-in
      redirectFallbackRef.current = window.setTimeout(() => {
        redirectFallbackRef.current = null;
        if (window.location.pathname === "/login") {
          window.location.replace(destination);
        }
      }, 1000);
      router.replace(destination);
    } catch (err: unknown) {
      const status = typeof err === "object" && err !== null && "status" in err
        ? err.status : undefined;
      const data = typeof err === "object" && err !== null && "data" in err
        ? err.data : undefined;
      if (
        status === 403 && typeof data === "object" && data !== null &&
        "requiresVerification" in data && data.requiresVerification === true
      ) {
        const verificationEmail = "email" in data && typeof data.email === "string" && data.email
          ? data.email : email;
        router.replace(`/verify-email?email=${encodeURIComponent(verificationEmail)}`);
        return;
      }
      setSignInError(status === 401
        ? { kind: "credentials" }
        : { kind: "message", message: getErrorMessage(err) });
      if (status === 400 || status === 401) setPwd("");
      setLoading(false);
    }
  };

  // OAuth login handler - delegates to Auth.js
  const handleSocialLogin = (provider: NativeOAuthProvider) => {
    if (isProviderDisabled(provider)) {
      setSignInError({
        kind: "message",
        message: t("This sign-in provider is not configured right now"),
      });
      return;
    }

    if (!postNativeOAuth(provider)) {
      const destination = authReturnPath(new URLSearchParams(window.location.search).get("next"));
      void signIn(provider, buildOAuthSignInOptions(destination));
    }
  };

  const isProviderDisabled = (provider: string) =>
    loading || !providersLoaded || !oauthProviders ||
    !isOAuthProviderConfigured(provider, oauthProviders);

  return (
    <div className="flex min-h-dvh bg-background">
      <main className={nativeAppBridge ? "flex min-h-dvh flex-1 flex-col justify-center bg-background px-5 py-6" : `${authPageClass} flex-1`}>
        <div className={authColumnClass}>
          <AuthBrandLink inNativeApp={Boolean(nativeAppBridge)} />
          <h1 className={nativeAppBridge ? "mt-6 font-serif text-2xl font-semibold tracking-tight text-text" : `mt-10 ${authTitleClass}`}>
            {t("Sign in to your account")}
          </h1>
          <p className="mt-2 text-sm text-text-secondary">
            {t("Welcome back. Pick up where you left off.")}
          </p>
        </div>

        <div className={`${nativeAppBridge ? "mt-6" : "mt-8"} ${authColumnClass}`}>
          <div>
            <form noValidate aria-busy={loading} onSubmit={handleSubmit} method="POST" className="space-y-5">
              {signInError && (
                <div ref={errRef} role="alert" tabIndex={-1}>
                  <Alert
                    variant="error"
                    title={t("Sign in failed")}
                    description={signInError.kind === "credentials" ? (
                      <p>
                        {t("That email and password don’t match an account. Check them and try again.")}{" "}
                        <Link href="/forgot-password" className={authLinkClass}>
                          {t("Reset your password")}
                        </Link>
                      </p>
                    ) : signInError.message}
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
                    ref={userRef}
                    id="email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={handleEmailChange}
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

              <div>
                <label
                  htmlFor="password"
                  className={authLabelClass}
                >
                  {t("Password")}
                </label>
                <div className="mt-1.5">
                  <input
                    ref={passwordRef}
                    id="password"
                    name="password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={pwd}
                    onChange={handlePasswordChange}
                    aria-invalid={Boolean(passwordError)}
                    aria-describedby={passwordError ? "password-error" : undefined}
                    className={authInputClass}
                  />
                </div>
                {passwordError && (
                  <p id="password-error" role="alert" className={`mt-1 text-xs ${authErrorTextClass}`}>
                    {t(passwordError)}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between">
                <div className="flex gap-3">
                  <div className="flex h-6 shrink-0 items-center">
                    <input
                      id="remember-me"
                      name="remember-me"
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className={authCheckboxClass}
                    />
                  </div>
                  <label
                    htmlFor="remember-me"
                    className="block text-sm/6 text-text-secondary"
                  >
                    {t("Remember me")}
                  </label>
                </div>

                <Link
                  href="/forgot-password"
                  className={`text-sm/6 ${authLinkClass}`}
                >
                  {t("Forgot password?")}
                </Link>
              </div>

              <div>
                <button
                  type="submit"
                  disabled={loading}
                  className={authPrimaryButtonClass}
                >
                  {loading ? t("Signing in...") : t("Sign in")}
                </button>
              </div>
            </form>
              <p role="status" aria-live="polite" className="sr-only">{loading ? t("Signing in...") : ""}</p>

            <div>
              <p ref={providerStatusRef} tabIndex={-1} role="status" className="mt-6 rounded-radius-md text-center text-sm text-text-tertiary focus:outline-2 focus:outline-offset-2 focus:outline-accent">
                {!providersLoaded ? t("Loading...") :
                  !oauthProviders ? t("error.something_went_wrong") :
                    !isOAuthProviderConfigured("google", oauthProviders) || !isOAuthProviderConfigured("github", oauthProviders)
                      ? t("This sign-in provider is not configured right now") : null}
              </p>
              {providersLoaded && !oauthProviders && (
                <button type="button" onClick={() => {
                  providerStatusRef.current?.focus();
                  setProvidersLoaded(false);
                  setProvidersAttempt((attempt) => attempt + 1);
                }} className="mx-auto mt-2 block min-h-11 rounded-radius-md px-3 text-sm font-semibold text-accent hover:bg-subtle hover:text-accent-hover">
                  {t("Try again")}
                </button>
              )}
              <div className={`${nativeAppBridge ? "mt-5" : "mt-6"} flex items-center gap-x-4`}>
                <div className="w-full flex-1 border-t border-border" />
                <p className="text-xs/6 font-medium text-nowrap text-text-tertiary">
                  {t("Or continue with")}
                </p>
                <div className="w-full flex-1 border-t border-border" />
              </div>

              <OAuthButtons isDisabled={isProviderDisabled} onSelect={handleSocialLogin} />
            </div>
          </div>

          <p className="mt-8 text-center text-sm/6 text-text-secondary">
            {t("Don't have an account?")}{" "}
            <Link
              href="/register"
              className={authLinkClass}
            >
              {t("Create one")}
            </Link>
          </p>
          {nativeAppBridge && (
            <button
              type="button"
              onClick={postNativeUpdates}
              className="mx-auto mt-2 block min-h-11 px-3 text-sm text-text-tertiary hover:text-text"
            >
              {t("Check for updates")}
            </button>
          )}
        </div>
      </main>
      {!nativeAppBridge && <AuthShowcase />}
    </div>
  );
}
