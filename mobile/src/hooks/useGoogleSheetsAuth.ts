import { useEffect, useState } from 'react';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import { ResponseType } from 'expo-auth-session';
import { useAuth } from './useAuth';

WebBrowser.maybeCompleteAuthSession();

const WEB_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const IOS_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const ANDROID_ID = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID;

export const isGoogleSheetsConfigured = !!(WEB_ID || IOS_ID || ANDROID_ID);

export function useGoogleSheetsAuth(onAuthorized?: () => void) {
  const { user, updateProfile } = useAuth();
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [request, response, promptAsync] = Google.useAuthRequest({
    responseType: ResponseType.Code,
    shouldAutoExchangeCode: false,
    usePKCE: true,
    extraParams: {
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    },
    webClientId: WEB_ID || 'not-configured',
    iosClientId: IOS_ID || WEB_ID || 'not-configured',
    androidClientId: ANDROID_ID || WEB_ID || 'not-configured',
    scopes: [
      'openid',
      'profile',
      'email',
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/spreadsheets',
    ],
  });

  useEffect(() => {
    if (!response) return;

    if (response.type === 'success') {
      const code = response.params?.code;
      const accessToken =
        response.authentication?.accessToken ||
        response.params?.access_token ||
        (response as any).params?.id_token;

      if (code || accessToken) {
        setIsAuthorizing(true);
        setStatusMessage('Autorizando acesso ao Google Planilhas...');
        const payload = code
          ? {
              googleAuthCode: code,
              googleCodeVerifier: request?.codeVerifier,
              googleRedirectUri: request?.redirectUri,
            }
          : { googleAccessToken: accessToken };

        updateProfile(payload)
          .then(() => {
            setStatusMessage('Google Planilhas autorizado com sucesso!');
            onAuthorized?.();
            setTimeout(() => setStatusMessage(null), 4000);
          })
          .catch(() => {
            setStatusMessage('Erro ao salvar autorização do Google Planilhas.');
            setTimeout(() => setStatusMessage(null), 4000);
          })
          .finally(() => {
            setIsAuthorizing(false);
          });
      }
    } else if (response.type === 'error') {
      setStatusMessage('Autorização do Google Planilhas cancelada ou recusada.');
      setIsAuthorizing(false);
      setTimeout(() => setStatusMessage(null), 4000);
    }
  }, [response]);

  const authorizeGoogleSheets = async () => {
    setStatusMessage(null);
    if (!isGoogleSheetsConfigured) {
      await connectDevSimulated();
      return;
    }
    setIsAuthorizing(true);
    try {
      await promptAsync();
    } catch (err: any) {
      setStatusMessage(err?.message || 'Falha ao abrir autorização do Google Planilhas.');
      setIsAuthorizing(false);
    }
  };

  const connectDevSimulated = async () => {
    setIsAuthorizing(true);
    try {
      const devToken = `dev_token_:${user?.email || 'murieldelvaux@gmail.com'}:${encodeURIComponent(user?.name || 'Muriel')}`;
      await updateProfile({ googleAccessToken: devToken });
      setStatusMessage('Google Planilhas conectado em modo de teste!');
      onAuthorized?.();
      setTimeout(() => setStatusMessage(null), 4000);
    } catch {
      setStatusMessage('Erro ao conectar em modo de teste.');
    } finally {
      setIsAuthorizing(false);
    }
  };

  return {
    authorizeGoogleSheets,
    isAuthorizing,
    statusMessage,
    setStatusMessage,
    hasGoogleConnected: !!(user?.hasGoogleConnected || user?.googleAccessToken),
    ready: !!request || !isGoogleSheetsConfigured,
  };
}
