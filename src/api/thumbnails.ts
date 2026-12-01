import { getBearerToken, validateJWT } from "../auth";
import { respondWithJSON } from "./json";
import { getVideo, updateVideo } from "../db/videos";
import type { ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, UserForbiddenError } from "./errors";

const MAX_UPLOAD_SIZE = 10 << 20

type Thumbnail = {
  data: string;
  mediaType: string;
};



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

  const arrBuffer = await media.arrayBuffer()

  const thumbnail: Thumbnail = {
    data: Buffer.from(arrBuffer).toString("base64"),
    mediaType: media.type
  }

  const video = getVideo(cfg.db, req.params.videoId)

  if (video?.userID !== userID) {
    throw new UserForbiddenError("Current user is not allowed to access this resource")
  }


  video.thumbnailURL = `data:<${thumbnail.mediaType}>;base64,<${thumbnail.data}>`

  updateVideo(cfg.db, video)




  return respondWithJSON(200, video);
}
