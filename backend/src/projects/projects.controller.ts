import { Controller, Post, Get, Put, Delete, Patch, Body, Req, UseGuards, Param, ParseIntPipe, Query, UseInterceptors, UploadedFile, ForbiddenException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProjectsService } from './projects.service';
import { ProjectAiService } from './project-ai.service';
import { AuthGuard } from '../auth/auth.guard';
import { MAX_DOCUMENT_BYTES } from './document-naming';

@UseGuards(AuthGuard)
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly projectAiService: ProjectAiService
  ) {}

  @Get('active-timer')
  getMyActiveTimer(@Req() req) {
    return this.projectsService.getMyActiveTimer(req.user.companyId, req.user.sub);
  }

  @Post()
  createProject(@Req() req, @Body() data: any) {
    return this.projectsService.createProject(req.user.companyId, req.user.employeeId ?? req.user.sub, data);
  }

  @Post('ai-onboarding')
  createAiProject(@Req() req, @Body() data: any) {
    return this.projectsService.createAiProject(req.user.companyId, req.user.employeeId ?? req.user.sub, data);
  }

  @Post(':id/documents')
  // An explicit ceiling, rather than multer's default of none. Without it an
  // oversized file is only stopped by the reverse proxy, which answers 413
  // with an HTML error page and no message the UI can show.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES } }))
  uploadProjectDocument(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
    // Optional: the name to store it under, when the user renamed the file
    // before it was uploaded. The extension is preserved either way.
    @Body('name') name?: string,
  ) {
    // employeeId, not sub. ProjectDocument.uploadedBy is a foreign key to
    // Employee, and this was passing the User id — so "uploaded by" resolved
    // to whichever employee happened to share that number, or to nobody.
    return this.projectsService.uploadProjectDocument(
      req.user.companyId, id, req.user.employeeId ?? req.user.sub, file, name,
    );
  }

  @Get(':id/documents')
  listProjectDocuments(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.listProjectDocuments(req.user.companyId, id);
  }

  /** Renames the document. The extension is kept whatever the caller sends. */
  @Patch(':id/documents/:documentId')
  renameProjectDocument(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Param('documentId', ParseIntPipe) documentId: number,
    @Body('name') name: string,
  ) {
    return this.projectsService.renameProjectDocument(req.user.companyId, id, documentId, name);
  }

  @Delete(':id/documents/:documentId')
  deleteProjectDocument(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Param('documentId', ParseIntPipe) documentId: number,
  ) {
    return this.projectsService.deleteProjectDocument(req.user.companyId, id, documentId);
  }

  @Post(':id/analyze')
  analyzeProjectDocuments(
    @Req() req, 
    @Param('id', ParseIntPipe) id: number,
    @Body() body: any
  ) {
    return this.projectAiService.analyzeProjectDocuments(
      req.user.companyId, 
      id, 
      body?.resourceConstraints, 
      body?.aiModel
    );
  }

  @Get(':id/analysis')
  getProjectAnalysis(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.getProjectAnalysis(req.user.companyId, id);
  }

  @Post(':id/kickoff')
  kickoffProject(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.kickoffProject(req.user.companyId, id);
  }

  /** Numbers for the project tab strip, in one call rather than five. */
  @Get(':id/tab-counts')
  getTabCounts(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.getTabCounts(req.user.companyId, id);
  }

  @Get(':id/activity')
  getProjectActivity(@Req() req, @Param('id', ParseIntPipe) id: number, @Query('limit') limit?: string) {
    return this.projectsService.getProjectActivity(req.user.companyId, id, limit ? +limit : 50);
  }

  @Get('timesheets/my-week')
  getMyTimesheets(@Req() req, @Query('startDate') startDate: string, @Query('endDate') endDate: string) {
    return this.projectsService.getMyTimesheets(req.user.companyId, req.user.sub, startDate, endDate);
  }

  @Get()
  getProjects(@Req() req, @Query('employeeId') employeeId?: string) {
    // 17 Nov 2026: ?employeeId= lists one person's boards (profile Projects tab).
    const forEmployee = employeeId ? Number(employeeId) : undefined;
    return this.projectsService.getProjects(req.user.companyId, req.user.sub, req.user.role,
      forEmployee && Number.isFinite(forEmployee) ? forEmployee : undefined);
  }

  @Get('archived')
  getArchivedProjects(@Req() req) {
    return this.projectsService.getArchivedProjects(req.user.companyId, req.user.sub, req.user.role);
  }

  @Get(':id')
  getProjectDetails(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.getProjectDetails(req.user.companyId, id, req.user.sub, req.user.role);
  }

  /** §PB3: hours logged on this project, per person and per day. */
  @Get(':id/timesheet-graph')
  getTimesheetGraph(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Query('days') days?: string,
  ) {
    return this.projectsService.getProjectTimesheetGraph(
      req.user.companyId, id, days ? parseInt(days, 10) : 30,
    );
  }

  @Get(':id/summary')
  getProjectSummary(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.getProjectSummary(
      req.user.companyId, id, req.user.employeeId ?? null, req.user.role,
    );
  }

  @Patch(':id/archive')
  archiveProject(@Req() req, @Param('id', ParseIntPipe) id: number, @Body('force') force: boolean) {
    return this.projectsService.archiveProject(req.user.companyId, id, force);
  }

  @Patch(':id/unarchive')
  unarchiveProject(
    @Req() req,
    @Param('id', ParseIntPipe) id: number
  ) {
    return this.projectsService.unarchiveProject(req.user.companyId, id);
  }

  /** What changing the project code would rename (super admin). */
  @Get(':id/key-change')
  previewKeyChange(@Req() req, @Param('id', ParseIntPipe) id: number, @Query('key') key: string) {
    this.assertSuperAdmin(req);
    return this.projectsService.previewProjectKeyChange(req.user.companyId, id, key);
  }

  /** Change the project code and every task ID that carries it (super admin). */
  @Patch(':id/key')
  changeKey(@Req() req, @Param('id', ParseIntPipe) id: number, @Body('key') key: string) {
    this.assertSuperAdmin(req);
    return this.projectsService.changeProjectKey(req.user.companyId, id, key, req.user.employeeId ?? null);
  }

  // ── Subprojects (administrators; checked in the service) ──────────────

  /** A new subproject: `{ name, subCode, pmIds, memberIds?, budgetAmount?, startDate?, endDate? }`. */
  @Post(':id/subprojects')
  createSubproject(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.projectsService.createSubproject(req.user.companyId, req.user.employeeId ?? req.user.sub, req.user.role, id, body);
  }

  /** Put an existing project under this one: `{ projectId, subCode }`. Renames its code and tasks. */
  @Post(':id/subprojects/attach')
  attachSubproject(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.projectsService.attachSubproject(req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body);
  }

  /** Take this subproject out from under its parent. */
  @Post(':id/detach')
  detachSubproject(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.detachSubproject(req.user.companyId, req.user.role, id);
  }

  /** Change this subproject's own part of the code: `{ subCode }`. */
  @Patch(':id/sub-code')
  changeSubCode(@Req() req, @Param('id', ParseIntPipe) id: number, @Body('subCode') subCode: string) {
    return this.projectsService.changeSubCode(req.user.companyId, req.user.employeeId ?? null, req.user.role, id, subCode);
  }

  /** SEPARATE or SHARED budgets for this parent's subprojects: `{ budgetMode }`. */
  @Patch(':id/budget-mode')
  setBudgetMode(@Req() req, @Param('id', ParseIntPipe) id: number, @Body('budgetMode') budgetMode: string) {
    return this.projectsService.setBudgetMode(req.user.companyId, req.user.role, id, budgetMode);
  }

  private assertSuperAdmin(req: any) {
    if (!['SUPERADMIN', 'SUPER_ADMIN'].includes(req.user?.role)) {
      throw new ForbiddenException('Only a super admin can change a project code');
    }
  }

  @Put(':id')
  updateProject(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() data: any) {
    return this.projectsService.updateProject(req.user.companyId, id, data, req.user.employeeId);
  }

  /**
   * Create a new project using `id` as a blueprint. Historical data (activity,
   * time logs, financials, comments) is excluded by default — the payload's
   * `copy` flags decide what is duplicated, `dateMode` how content dates move,
   * `pmIds`/`memberIds` replace the team, and `overrides` edits any of the
   * copied identity, scheduled, budget or tracking fields.
   */
  @Post(':id/duplicate')
  duplicateProject(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: any,
  ) {
    const actorEmployeeId = req.user.employeeId ?? req.user.sub;
    return this.projectsService.duplicateProject(
      req.user.companyId,
      actorEmployeeId,
      req.user.role,
      id,
      data,
    );
  }

  @Get(':id/members')
  getProjectMembers(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.getProjectMembers(req.user.companyId, id);
  }

  @Put(':id/star')
  toggleProjectStar(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.projectsService.toggleProjectStar(req.user.companyId, id, req.user.sub);
  }

  @Post(':id/members')
  addProjectMember(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() data: { employeeId: number, role?: string }) {
    const actorEmployeeId = req.user.employeeId ?? req.user.sub;
    return this.projectsService.addProjectMember(req.user.companyId, id, data.employeeId, data.role || 'MEMBER', actorEmployeeId, req.user.role);
  }

  @Delete(':id/members/:employeeId')
  removeProjectMember(
    @Req() req, 
    @Param('id', ParseIntPipe) id: number, 
    @Param('employeeId', ParseIntPipe) employeeId: number
  ) {
    return this.projectsService.removeProjectMember(req.user.companyId, id, employeeId, req.user.employeeId);
  }
}
