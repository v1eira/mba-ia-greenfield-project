import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface VideoProbe {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  metadata: Record<string, unknown>;
}

interface FfprobeOutput {
  format?: Record<string, unknown>;
  streams?: Array<Record<string, unknown>>;
}

/** Extracts duration/dimensions/metadata with ffprobe (no shell involved). */
export async function probeVideo(filePath: string): Promise<VideoProbe> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-show_format',
    '-show_streams',
    '-of',
    'json',
    filePath,
  ]);
  const parsed = JSON.parse(stdout) as FfprobeOutput;
  const format = parsed.format ?? {};
  const streams = parsed.streams ?? [];
  const videoStream =
    streams.find((stream) => stream.codec_type === 'video') ?? streams[0];

  const duration = Number(format.duration);
  return {
    durationSeconds: Number.isFinite(duration) ? duration : null,
    width: typeof videoStream?.width === 'number' ? videoStream.width : null,
    height: typeof videoStream?.height === 'number' ? videoStream.height : null,
    metadata: {
      formatName: format.format_name ?? null,
      bitRate: format.bit_rate ?? null,
      size: format.size ?? null,
      streams: streams.map((stream) => ({
        codecType: stream.codec_type ?? null,
        codecName: stream.codec_name ?? null,
        width: stream.width ?? null,
        height: stream.height ?? null,
        duration: stream.duration ?? null,
      })),
    },
  };
}

/**
 * Extracts a single JPEG frame as thumbnail, around 10% into the video
 * (falling back to the first second for very short videos).
 */
export async function extractThumbnail(
  filePath: string,
  outputPath: string,
  durationSeconds: number | null,
): Promise<void> {
  const atSeconds =
    durationSeconds && durationSeconds > 2
      ? Math.min(durationSeconds * 0.1, durationSeconds - 0.5)
      : 0;
  await execFileAsync('ffmpeg', [
    '-y',
    '-ss',
    String(atSeconds),
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    outputPath,
  ]);
}
