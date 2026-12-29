import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class InitiateUploadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName: string;

  @IsString()
  @Matches(/^video\/[a-z0-9.+-]+$/i, {
    message: 'contentType must be a video/* media type',
  })
  contentType: string;

  @IsInt()
  @Min(1)
  sizeBytes: number;
}
