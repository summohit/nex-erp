import { Controller, Get, Post, Put, Body, Param, Query, UseGuards, Request, ParseIntPipe } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { PayrollReviewService } from './payroll-review.service';

/** Point 12 (29 Nov 2026): draft payslip review + salary queries. */
@Controller('payroll/review')
@UseGuards(AuthGuard)
export class PayrollReviewController {
  constructor(private readonly svc: PayrollReviewService) {}
  private actor(req: any) { return { companyId: req.user.companyId, employeeId: Number(req.user.employeeId) || -1, role: req.user.role || 'EMPLOYEE' }; }

  @Get()
  status(@Request() req, @Query('month') month: string, @Query('year') year: string) { return this.svc.status(this.actor(req), Number(month), Number(year)); }

  @Post('open')
  open(@Request() req, @Body() body: any) { return this.svc.open(this.actor(req), body); }

  @Put()
  update(@Request() req, @Body() body: any) { return this.svc.update(this.actor(req), body); }

  @Get('me')
  myDrafts(@Request() req) { return this.svc.myDrafts(this.actor(req)); }

  @Post('me/queries')
  raise(@Request() req, @Body() body: any) { return this.svc.raise(this.actor(req), body); }

  @Get('queries')
  list(@Request() req, @Query('month') month: string, @Query('year') year: string) { return this.svc.list(this.actor(req), Number(month), Number(year)); }

  @Put('queries/:id')
  answer(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.svc.answer(this.actor(req), id, body); }
}
