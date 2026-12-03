import { respondWithJSON } from "./json";
import { type ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, UserForbiddenError } from "./errors";
import { getBearerToken, validateJWT } from "../auth";
import { getVideo, updateVideo } from "../db/videos";
import path from "node:path";
import { randomBytes } from "node:crypto";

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

  try {
    const s3Key = `${videoId}.${extention[1]}`
    const s3Video = cfg.s3Client.file(s3Key,{type: media.type})
     console.log('Starting S3 upload')

    const s3WrittenBytes = await s3Video.write(Bun.file(tmpFilePath))
    console.log(`Written ${s3WrittenBytes} bytes to s3`)

    videoMetadata.videoURL = `https://${cfg.s3Bucket}.s3.${cfg.s3Region}.amazonaws.com/${s3Key}`
    updateVideo(cfg.db, videoMetadata)

  } catch (err: unknown) {
    if (err instanceof Error){
      throw new Error(`Failed to write file to s3: ${err.name} ${err.message}`)
    }
  } finally {
    console.log("Clearing temp storage")
    await Bun.file(tmpFilePath).delete()
  }


  return respondWithJSON(200, null);
}
