import { plainToInstance, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Staging = 'staging',
  Production = 'production',
}

/**
 * Environment variables, validated once at startup.
 * The app refuses to start when a required variable is missing or invalid.
 */
export class EnvironmentVariables {
  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @IsInt()
  @Min(1)
  @Max(65535)
  @Type(() => Number)
  PORT: number = 3001;

  @IsString()
  @IsNotEmpty()
  APP_TIMEZONE: string = 'Asia/Jakarta';

  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET: string;

  @IsInt()
  @Min(60)
  @Type(() => Number)
  JWT_ACCESS_TTL_SECONDS: number = 900;

  @IsInt()
  @Min(1)
  @Type(() => Number)
  JWT_REFRESH_TTL_DAYS: number = 7;

  /** Comma-separated list of allowed frontend origins */
  @IsString()
  @IsNotEmpty()
  CORS_ORIGINS: string;

  @IsString()
  @IsNotEmpty()
  UPLOAD_DIR: string = './uploads';

  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  MAX_UPLOAD_MB: number = 25;

  /** Number of reverse proxies in front of the app (0 = none). Needed to read the real client IP. */
  @IsInt()
  @Min(0)
  @Max(5)
  @Type(() => Number)
  TRUST_PROXY_HOPS: number = 0;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    const details = errors
      .map(
        (e) =>
          `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
      )
      .join('; ');
    throw new Error(`Invalid environment configuration — ${details}`);
  }
  return validated;
}
