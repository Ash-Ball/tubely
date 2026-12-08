import { type ApiConfig } from "./config";
import type { Video } from "./db/videos";

function generatePresignedURL(cfg: ApiConfig, key: string, expireTime: number): string {
    const url = Bun.S3Client.presign(key, {
        expiresIn: expireTime,
        bucket: cfg.s3Bucket,
        region: cfg.s3Region
     })

     return url
}

export function dbVideoToSignedVideo(cfg: ApiConfig, video: Video) {
    const modifiedVideo = video

    if (!video.videoURL) {
        return video
    } else {
        modifiedVideo.videoURL = generatePresignedURL(cfg, video.videoURL, 1000)
        return modifiedVideo
    }

    
    
}