import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LettersModule } from '../letters/letters.module';
import { MailModule } from '../mail/mail.module';
import { LetterheadsController } from './letterheads.controller';
import { LetterheadsService } from './letterheads.service';

@Module({
  imports: [PrismaModule, LettersModule, MailModule],
  controllers: [LetterheadsController],
  providers: [LetterheadsService],
})
export class LetterheadsModule {}
