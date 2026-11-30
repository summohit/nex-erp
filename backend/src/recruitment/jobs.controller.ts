import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, NotFoundException } from '@nestjs/common';
import { PermissionsService } from '../permissions/permissions.service';
import { JobsService } from './jobs.service';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';

/**
 * Creating, editing and deleting job postings needs recruitment/jobs. Reading
 * them is also allowed to people who schedule or run interviews, whose forms
 * list the open jobs. Until now any signed-in employee could change them.
 */
@Controller('recruitment/jobs')
@UseGuards(AuthGuard, PermissionsGuard)
export class JobsController {
  constructor(
    private readonly jobsService: JobsService,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * Point 6 (29 Nov 2026): people without Job Postings access (e.g. HR who
   * recruit) see only the jobs where they are the recruiter, read-only.
   * Returns null when the person sees every job.
   */
  private async ownJobsOnly(req: any): Promise<number | null> {
    const role = req.user?.role;
    if (role === 'SUPERADMIN' || role === 'ADMIN') return null;
    const full = await this.permissions.hasPermission(req.user.companyId, role, 'recruitment/jobs', 'VIEW');
    return full ? null : Number(req.user.employeeId) || -1;
  }

  @Get()
  @Permissions('recruitment/jobs', 'recruitment/candidates', 'recruitment/interviews')
  async findAll(@Request() req) {
    const jobs = await this.jobsService.findAll(req.user.companyId);
    const own = await this.ownJobsOnly(req);
    return own === null ? jobs : (jobs as any[]).filter(j => j.recruiterId === own);
  }

  @Get(':id/detail')
  @Permissions('recruitment/jobs', 'recruitment/candidates', 'recruitment/interviews')
  async getJobDetail(@Request() req, @Param('id') id: string) {
    const job: any = await this.jobsService.getJobDetail(+id, req.user.companyId);
    const own = await this.ownJobsOnly(req);
    if (own !== null && job?.recruiterId !== own) throw new NotFoundException('Job not found');
    return job;
  }

  @Post()
  @Permissions('recruitment/jobs')
  create(@Request() req, @Body() data: any) {
    return this.jobsService.create(req.user.companyId, data);
  }

  @Put(':id')
  @Permissions('recruitment/jobs')
  update(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.jobsService.update(+id, req.user.companyId, data);
  }

  @Delete(':id')
  @Permissions('recruitment/jobs')
  remove(@Request() req, @Param('id') id: string) {
    return this.jobsService.remove(+id, req.user.companyId);
  }
}

