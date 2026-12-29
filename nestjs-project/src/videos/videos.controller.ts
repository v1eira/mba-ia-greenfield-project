import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideosService } from './videos.service';

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @ApiBearerAuth()
  @Post('uploads')
  @ApiOperation({
    summary: 'Start a video upload (multipart, direct to storage)',
    description:
      'Pre-registers the video as a draft in the owner channel and returns ' +
      'presigned URLs for each part. The file (up to 10GB) is uploaded by ' +
      'the client straight to the object storage, never through this API.',
  })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ) {
    return this.videosService.initiateUpload(user.sub, dto);
  }

  @ApiBearerAuth()
  @Post(':publicId/complete-upload')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete a multipart upload and start processing',
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: CompleteUploadDto,
  ) {
    return this.videosService.completeUpload(user.sub, publicId, dto);
  }

  @ApiBearerAuth()
  @Get('mine')
  @ApiOperation({ summary: 'List videos of the authenticated user channel' })
  async listOwnVideos(@CurrentUser() user: JwtPayload) {
    return this.videosService.listOwnVideos(user.sub);
  }

  @ApiBearerAuth()
  @Get('mine/:publicId')
  @ApiOperation({ summary: 'Get own video in any status' })
  async getOwnVideo(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.videosService.getOwnVideo(user.sub, publicId);
  }

  @ApiBearerAuth()
  @Get('mine/:publicId/stream')
  @ApiOperation({ summary: 'Presigned streaming URL for own video' })
  async getOwnStreamUrl(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.videosService.getOwnStreamUrl(user.sub, publicId, false);
  }

  @ApiBearerAuth()
  @Get('mine/:publicId/download')
  @ApiOperation({ summary: 'Presigned download URL for own video' })
  async getOwnDownloadUrl(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.videosService.getOwnStreamUrl(user.sub, publicId, true);
  }

  @Public()
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a published (ready) video by its public id',
  })
  async getPublicVideo(@Param('publicId') publicId: string) {
    return this.videosService.getPublicVideo(publicId);
  }

  @Public()
  @Get(':publicId/stream')
  @ApiOperation({
    summary: 'Presigned streaming URL (range requests served by storage)',
  })
  async getPublicStreamUrl(@Param('publicId') publicId: string) {
    return this.videosService.getPublicStreamUrl(publicId, false);
  }

  @Public()
  @Get(':publicId/download')
  @ApiOperation({ summary: 'Presigned download URL for a ready video' })
  async getPublicDownloadUrl(@Param('publicId') publicId: string) {
    return this.videosService.getPublicStreamUrl(publicId, true);
  }
}
