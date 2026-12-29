import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './entities/video.entity';
import { StorageService } from './storage.service';
import { VideoProcessingService } from './video-processing.service';
import { VideoQueueService } from './video-queue.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [TypeOrmModule.forFeature([Video, Channel])],
  controllers: [VideosController],
  providers: [
    VideosService,
    StorageService,
    VideoQueueService,
    VideoProcessingService,
  ],
  exports: [VideosService, VideoProcessingService, StorageService],
})
export class VideosModule {}
