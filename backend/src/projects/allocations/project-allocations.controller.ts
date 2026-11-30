import { Controller, Get, Put, Post, Body, Param, Req, UseGuards, ParseIntPipe } from '@nestjs/common';
import { AuthGuard } from '../../auth/auth.guard';
import { ProjectAllocationsService } from './project-allocations.service';

/** Points 16, 18, 21 (30 Nov 2026): planned hours per person. */
@Controller('projects')
@UseGuards(AuthGuard)
export class ProjectAllocationsController {
  constructor(private readonly svc: ProjectAllocationsService) {}
  private actor(req: any) { return { companyId: req.user.companyId, employeeId: Number(req.user.employeeId) || -1, role: req.user.role || 'EMPLOYEE' }; }

  @Post('allocations/check')
  check(@Req() req, @Body() body: any) { return this.svc.check(this.actor(req), body); }

  @Get(':id/allocations')
  get(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.svc.get(this.actor(req), id); }

  @Put(':id/allocations')
  save(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.svc.save(this.actor(req), id, body); }
}
