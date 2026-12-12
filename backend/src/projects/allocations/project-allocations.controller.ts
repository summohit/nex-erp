import { Controller, Get, Put, Post, Body, Param, Req, Res, UseGuards, ParseIntPipe } from '@nestjs/common';
import { ProjectEstimateService } from './project-estimate.service';
import { AuthGuard } from '../../auth/auth.guard';
import { ProjectAllocationsService } from './project-allocations.service';
import { ProjectReportService } from './project-report.service';
import { Query } from '@nestjs/common';

/** Points 16, 18, 21 (30 Nov 2026): planned hours per person. */
@Controller('projects')
@UseGuards(AuthGuard)
export class ProjectAllocationsController {
  constructor(private readonly svc: ProjectAllocationsService, private readonly report: ProjectReportService, private readonly estimate: ProjectEstimateService) {}
  private actor(req: any) { return { companyId: req.user.companyId, employeeId: Number(req.user.employeeId) || -1, role: req.user.role || 'EMPLOYEE' }; }

  /** Point 21 (2 Dec 2026): resource estimate — preview only. */
  @Post('estimate')
  estimateCalc(@Req() req, @Body() body: any) { return this.estimate.calculate(this.actor(req), body); }

  @Post('estimate/pdf')
  async estimatePdf(@Req() req, @Body() body: any, @Res() res: any) {
    const buf = await this.estimate.pdf(this.actor(req), body);
    const file = `Resource-estimate-${String(body?.name || 'project').replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 60)}.pdf`;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${file}"`, 'Content-Length': buf.length });
    res.end(buf);
  }

  /** 12 Dec 2026: saved estimates — Super Admin and Admins (the service checks). */
  @Get('estimate/saved')
  listSaved(@Req() req) { return this.estimate.listSaved(this.actor(req)); }

  @Post('estimate/saved')
  saveEstimate(@Req() req, @Body() body: any) { return this.estimate.saveEstimate(this.actor(req), body); }

  @Get('estimate/project/:pid')
  projectSnapshot(@Req() req, @Param('pid', ParseIntPipe) pid: number) { return this.estimate.projectSnapshot(this.actor(req), pid); }

  @Get('estimate/saved/:eid')
  getSaved(@Req() req, @Param('eid', ParseIntPipe) eid: number) { return this.estimate.getSaved(this.actor(req), eid); }

  @Get('estimate/saved/:eid/history')
  history(@Req() req, @Param('eid', ParseIntPipe) eid: number) { return this.estimate.history(this.actor(req), eid); }

  @Get('estimate/saved/:eid/apply-preview')
  applyPreview(@Req() req, @Param('eid', ParseIntPipe) eid: number, @Query('projectId', ParseIntPipe) projectId: number) { return this.estimate.applyPreview(this.actor(req), eid, projectId); }

  @Post('estimate/saved/:eid/apply')
  apply(@Req() req, @Param('eid', ParseIntPipe) eid: number, @Body() body: any) { return this.estimate.applyToProject(this.actor(req), eid, Number(body?.projectId)); }

  @Post('estimate/saved/:eid/link')
  link(@Req() req, @Param('eid', ParseIntPipe) eid: number, @Body() body: any) { return this.estimate.linkNewProject(this.actor(req), eid, Number(body?.projectId)); }

  @Post('allocations/check')
  check(@Req() req, @Body() body: any) { return this.svc.check(this.actor(req), body); }

  /** Point 22 (1 Dec 2026): delivery reports, Super Admin only. */
  @Get('reports/delivery')
  deliverySummary(@Req() req, @Query() q: any) { return this.report.summary(this.actor(req), q); }

  @Get(':id/report')
  deliveryReport(@Req() req, @Param('id', ParseIntPipe) id: number, @Query() q: any) { return this.report.project(this.actor(req), id, q); }

  @Get(':id/allocations')
  get(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.svc.get(this.actor(req), id); }

  @Put(':id/allocations')
  save(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.svc.save(this.actor(req), id, body); }
}
