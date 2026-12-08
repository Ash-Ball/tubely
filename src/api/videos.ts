import { respondWithJSON } from "./json";
import { type ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, UserForbiddenError } from "./errors";
import { getBearerToken, validateJWT } from "../auth";
import { getVideo, updateVideo } from "../db/videos";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { dbVideoToSignedVideo } from "../s3Middleware";

const MAX_UPLOAD_SIZE = 1 << 30
const ALLOWED_VIDEO_TYPES = ['video/mp4']

export async function handlerUploadVideo(cfg: ApiConfig, req: BunRequest) {
  const { videoId } = req.params as { videoId?: string };
  if (!videoId) {
    throw new BadRequestError("Invalid video ID");
  }
  const token = getBearerToken(req.headers);
  const userID = validateJWT(token, cfg.jwtSecret);

  const videoMetadata = getVideo(cfg.db, videoId)

  if (!videoMetadata){
    throw new BadRequestError("Failed to get video metadata")
  }

  if (videoMetadata?.userID !== userID){
    throw new UserForbiddenError("You are not the owner of this video.")
  }

  const data = await req.formData()
  const media = data.get("video")
  if (!(media instanceof File)){
    throw new BadRequestError("Video file missing")
  }

  if (media.size > MAX_UPLOAD_SIZE) {
    throw new BadRequestError("File size is too large")
  }

  if (!ALLOWED_VIDEO_TYPES.includes(media.type)){
    throw new BadRequestError(`Video media type ${media.type} is not valid`)
  }
  const extention = media.type.split('/')
  const tmpFilePath = path.join(cfg.assetsRoot,`tmp`, extention[0] ,`${randomBytes(32).toString("base64url")}.${extention[1]}`)

  const localWrittenBytes = await Bun.write(tmpFilePath, media)
  console.log(`Written ${localWrittenBytes} bytes to temp local storage`)

  const processedFilePath = await processVideoForFastStart(tmpFilePath)
  const ratio = await getVideoAspectRatio(processedFilePath)


  try {
    const s3Key = `${ratio}/${videoId}.${extention[1]}`
    const s3Video = cfg.s3Client.file(s3Key,{type: media.type})
     console.log('Starting S3 upload')

    const s3WrittenBytes = await s3Video.write(Bun.file(processedFilePath))
    console.log(`Written ${s3WrittenBytes} bytes to s3 at ${s3Key}`)

    videoMetadata.videoURL = s3Key
    updateVideo(cfg.db, videoMetadata)

  } catch (err: unknown) {
    if (err instanceof Error){
      throw new Error(`Failed to write file to s3: ${err.name} ${err.message}`)
    }
  } finally {
    console.log("Clearing temp storage")
    await Bun.file(processedFilePath).delete()
  }

  const signedVideo = dbVideoToSignedVideo(cfg, videoMetadata)


  return respondWithJSON(200, signedVideo);
}


async function getVideoAspectRatio(filePath:string): Promise<string> {
  if (!Bun.file(filePath).exists()){
    throw new BadRequestError(`Video file at ${filePath} does not exist when getting video aspect ratio`)
  }

  console.log(`Starting ffprobe task for fast start on ${filePath}`)
  const proc = Bun.spawn(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", filePath], {
    stderr: "pipe",
    stdout: "pipe"
  })
  const stdoutText = await new Response(proc.stdout).text();
  const stderrText = await new Response(proc.stderr).text();
  const exit = await proc.exited

  if (exit !== 0) {
    throw new Error(`Error when getting video aspect ratio: ${stderrText}`)
  } else {
    console.log(`Ffprobe task completed`)
  }

  const output = JSON.parse(stdoutText);
  if (!output.streams || output.streams.length === 0) {
    throw new Error("No video streams found");
  }

  const { width, height } = output.streams[0];

  return width === Math.floor(16 * (height / 9))
    ? "landscape"
    : height === Math.floor(16 * (width / 9))
      ? "portrait"
      : "other";
}


async function processVideoForFastStart(filePath:string): Promise<string> {
  if (!Bun.file(filePath).exists()){
    throw new BadRequestError(`Video file at ${filePath} does not exist when processing video for fast start`)
  }

  const newFilePath = `${filePath}.processed`
  console.log(`Starting ffmpeg task for fast start on ${newFilePath}`)
  const proc = Bun.spawn(['ffmpeg', '-i', filePath, '-movflags', 'faststart', '-map_metadata', '-0', '-codec', 'copy', '-f', 'mp4', newFilePath], {
    stderr: "pipe",
    stdout: "pipe"
  })
  const stdoutText = await new Response(proc.stdout).text();
  const stderrText = await new Response(proc.stderr).text();
  const exit = await proc.exited
  if (exit !== 0) {
      throw new Error(`Error when processing video for fast start: ${stderrText}`)
  } else {
    console.log(`Ffmpeg task completed`)
  }
  await Bun.file(filePath).delete()
  console.log(`Deleted temp media`)

  return newFilePath

}

