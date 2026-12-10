import { IsIn, IsString, IsUrl, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class OrderConfirmationEmailDto {
  @IsUUID('4')
  orderId!: string;

  @IsUUID('4')
  userId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200000)
  payload!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(500)
  signature!: string;

  @Matches(/^[a-f0-9]{64}$/)
  payloadSha256!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  keyId!: string;

  @IsIn(['Ed25519'])
  algorithm!: string;

  @IsString()
  @MaxLength(50)
  total!: string;

  @IsUrl({ require_tld: false })
  @MaxLength(500)
  publicKeyUrl!: string;
}