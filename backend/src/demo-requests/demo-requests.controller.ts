import { Body, Controller, ForbiddenException, Get, Param, ParseIntPipe, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard, seconds } from '@nestjs/throttler';
import { AuthGuard } from '../auth/auth.guard';
import { isSuperAdmin } from '../common/company-roles';
import { DemoRequestsService } from './demo-requests.service';

/** Public: the website's "Book a demo" form. No auth, rate limited. */
@Controller('public/demo-requests')
export class PublicDemoRequestsController {
  constructor(private readonly service: DemoRequestsService) {}

  @Post()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(600), limit: 5 } })
  submit(@Body() body: any, @Request() req: any) {
    return this.service.submit(body ?? {}, req.ip);
  }
}

/** Admin panel: Super Admin only. */
@Controller('demo-requests')
@UseGuards(AuthGuard)
export class DemoRequestsController {
  constructor(private readonly service: DemoRequestsService) {}

  private guard(req: any) {
    if (!isSuperAdmin(req.user?.role)) throw new ForbiddenException('Only a Super Admin can see demo requests.');
  }

  @Get()
  list(@Request() req: any, @Query('status') status?: string) {
    this.guard(req);
    return this.service.list(status);
  }

  @Patch(':id')
  update(@Request() req: any, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    this.guard(req);
    return this.service.update(id, body ?? {});
  }
}
