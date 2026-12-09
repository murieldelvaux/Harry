import { Platform, Share } from 'react-native';

export function extractFileNameFromHeaders(
  headers: Record<string, any> | undefined,
  fallbackName: string,
): string {
  const disposition =
    headers?.['content-disposition'] ||
    headers?.['Content-Disposition'] ||
    '';
  if (typeof disposition === 'string') {
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8Match?.[1]) {
      return decodeURIComponent(utf8Match[1].replace(/["']/g, ''));
    }
    const stdMatch = disposition.match(/filename="?([^";\n]+)"?/i);
    if (stdMatch?.[1]) {
      return stdMatch[1].trim();
    }
  }
  return fallbackName;
}

export async function downloadBlobOrShare(params: {
  data: Blob | ArrayBuffer | string;
  fileName: string;
  mimeType: string;
}): Promise<{ delivered: boolean; method: 'web-download' | 'native-share' }> {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob =
      params.data instanceof Blob
        ? params.data
        : new Blob([params.data], { type: params.mimeType });
    const objectUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = params.fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1500);
    return { delivered: true, method: 'web-download' };
  }

  if (typeof params.data === 'string') {
    await Share.share({
      title: params.fileName,
      message: params.data,
    });
    return { delivered: true, method: 'native-share' };
  }

  if (params.data instanceof Blob && typeof params.data.text === 'function' && params.mimeType.includes('csv')) {
    const text = await params.data.text();
    await Share.share({
      title: params.fileName,
      message: text,
    });
    return { delivered: true, method: 'native-share' };
  }

  await Share.share({
    title: params.fileName,
    message: `Arquivo "${params.fileName}" pronto. Para download direto de .xlsx no dispositivo móvel, acesse o app Web ou exporte diretamente para o Google Planilhas.`,
  });
  return { delivered: true, method: 'native-share' };
}
