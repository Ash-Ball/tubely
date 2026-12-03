import { getBearerToken, validateJWT } from "../auth";
import { respondWithJSON } from "./json";
import { getVideo, updateVideo } from "../db/videos";
import type { ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, UserForbiddenError } from "./errors";
import path from "node:path";
import { bundlerModuleNameResolver } from "typescript";
import { randomBytes } from "node:crypto";

const MAX_UPLOAD_SIZE = 10 << 20
const ALLOWED_THUMB_TYPES = ['image/png', 'image/jpeg']




export async function handlerUploadThumbnail(cfg: ApiConfig, req: BunRequest) {
  const { videoId } = req.params as { videoId?: string };
  if (!videoId) {
    throw new BadRequestError("Invalid video ID");
  }

  const token = getBearerToken(req.headers);
  const userID = validateJWT(token, cfg.jwtSecret);

  console.log("uploading thumbnail for video", videoId, "by user", userID);

  const data = await req.formData()
  const media = data.get("thumbnail")
  if (!(media instanceof File)){
    throw new BadRequestError("Thumbnail file missing")
  }

  const video = getVideo(cfg.db, req.params.videoId)
  if (video?.userID !== userID) {
    throw new UserForbiddenError("Current user is not allowed to access this resource")
  }

  
  if (!ALLOWED_THUMB_TYPES.includes(media.type)){
    throw new BadRequestError(`Thumbnail media type ${media.type} is not valid`)
  }
  const extention = media.type.split('/')
  const thumbFileName = `${randomBytes(32).toString("base64url")}.${extention[1]}`
  const thumbPath = path.join(cfg.assetsRoot, thumbFileName)
  video.thumbnailURL = `http://localhost:${cfg.port}/assets/${thumbFileName}`

  Bun.write(thumbPath, media)

  updateVideo(cfg.db, video)




  return respondWithJSON(200, video);
}
