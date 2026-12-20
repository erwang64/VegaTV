export const FFMPEG_INSTALL = "winget install Gyan.FFmpeg";

/** Le backend sait-il convertir le son ? (version web uniquement) */
export async function hasFfmpeg(): Promise<boolean> {
  try {
    const response = await fetch("/api/capabilities");
    return response.ok && ((await response.json()) as { ffmpeg?: boolean }).ffmpeg === true;
  } catch {
    return false;
  }
}
