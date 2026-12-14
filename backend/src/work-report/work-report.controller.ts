import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { WorkReportService } from './work-report.service';

/** Work Report page (Super Admin): the nightly report for any date range. */
@Controller('work-report')
@UseGuards(AuthGuard)
export class WorkReportController {
  constructor(private reports: WorkReportService) {}

  /** Per-person totals for the page table. Dates are YYYY-MM-DD (IST days). */
  @Get()
  data(@Req() req, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.rangeData(req.user, from, to);
  }

  /** The same range as Excel (Totals + day-by-day sheets). */
  @Get('download')
  async download(@Req() req, @Res() res, @Query('from') from?: string, @Query('to') to?: string, @Query('employeeId') employeeId?: string, @Query('pmId') pmId?: string) {
    const { buffer, fileName } = await this.reports.rangeDownload(req.user, from, to, employeeId, pmId);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }
}
