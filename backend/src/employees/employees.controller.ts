import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, UseInterceptors, UploadedFile, BadRequestException, ForbiddenException, ParseIntPipe, Query } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ProfileCompletenessService } from './profile-completeness/profile-completeness.service';
import { uploadTypes } from './profile-completeness/document-policy';
import {
  ALL_DOCUMENT_TYPES, OPTIONAL_DOCUMENTS, PREVIOUS_EMPLOYMENT_DOCUMENTS, REQUIRED_DOCUMENTS,
} from './profile-completeness/profile-documents';
import { EmployeesService } from './employees.service';
import { EmployeeActivityService } from './employee-activity.service';
import { EmployeesImportService } from './employees-import.service';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsService } from '../permissions/permissions.service';

/**
 * Adding, editing, importing and deactivating employees belongs to the people
 * who run the directory. These routes used to check only that the caller was
 * signed in, so any employee could suspend a colleague or create an account
 * with any role.
 */
const DIRECTORY_MANAGERS = ['SUPERADMIN', 'ADMIN', 'HR'];
function requireDirectoryManager(req: any, role?: string | null) {
  if (!DIRECTORY_MANAGERS.includes(req.user?.role)) {
    throw new ForbiddenException('Only HR and administrators can change employee records.');
  }
  // Only a super admin can make another super admin.
  if (role === 'SUPERADMIN' && req.user.role !== 'SUPERADMIN') {
    throw new ForbiddenException('Only a super admin can grant the super admin role.');
  }
}

@Controller('employees')
@UseGuards(AuthGuard)
export class EmployeesController {
  constructor(
    private readonly employeesService: EmployeesService,
    private readonly employeesImportService: EmployeesImportService,
    private readonly profileCompleteness: ProfileCompletenessService,
    private readonly activity: EmployeeActivityService,
    private readonly permissions: PermissionsService,
  ) {}

  // ── 5 Dec 2026: Employees actions follow Roles & Permissions ──
  private static LABEL: Record<string, string> = {
    ADD: 'add employees', IMPORT: 'import employees', EDIT: "edit other people's profiles", DOCUMENTS: "manage other people's documents",
    SEND_EMAILS: 'send login or welcome emails', CHANGE_ROLE: 'change role or reporting manager', DELETE: 'deactivate or delete employees',
  };

  /** Must be allowed (role ticked, or the person's Allow). */
  private async must(req: any, action: string, grantRole?: string | null) {
    if ((await this.permissions.decide(req.user, 'employees', action)) !== true) {
      throw new ForbiddenException(`You don't have permission to ${EmployeesController.LABEL[action]}. Ask the Super Admin.`);
    }
    if (grantRole === 'SUPERADMIN' && req.user.role !== 'SUPERADMIN') throw new ForbiddenException('Only a super admin can grant the super admin role.');
  }

  /**
   * For routes whose service still has its own rules (self-edit, designation
   * "can edit profiles"): a Deny stops it, an Allow lets the person act as HR
   * for this call, and nothing set keeps the old rules.
   */
  private async actAs(req: any, action: string, targetId?: number): Promise<string> {
    const role = req.user.role;
    if (role === 'SUPERADMIN') return role;
    if (targetId && Number(req.user.employeeId) === Number(targetId) && (action === 'EDIT' || action === 'DOCUMENTS')) return role; // own profile
    const d = await this.permissions.decide(req.user, 'employees', action);
    if (d === false) throw new ForbiddenException(`You don't have permission to ${EmployeesController.LABEL[action]}. Ask the Super Admin.`);
    if (d === true) return 'HR';
    return role;
  }

  @Post('bulk-upload')
  @UseInterceptors(FileInterceptor('file'))
  async bulkUpload(
    @Request() req, 
    @UploadedFile() file: Express.Multer.File,
    @Body('departmentId') departmentId?: string,
    @Body('designationId') designationId?: string,
    @Body('role') role?: string
  ) {
    await this.must(req, 'IMPORT', role);
    if (!file) {
      throw new BadRequestException('No file uploaded.');
    }
    if (!file.originalname.endsWith('.csv')) {
      throw new BadRequestException('Only .csv files are supported.');
    }
    return this.employeesImportService.processCsv(
      req.user.companyId, 
      file.buffer,
      departmentId ? parseInt(departmentId, 10) : null,
      designationId ? parseInt(designationId, 10) : null,
      role || null
    );
  }

  @Get()
  findAll(@Request() req) {
    return this.employeesService.findAll(req.user.companyId, req.user.role);
  }

  @Get('basic-list')
  findBasicList(@Request() req) {
    return this.employeesService.findBasicList(req.user.companyId);
  }

  // Point 6 (9 Dec 2026): welcome email status for the list, and one person's history.
  @Get('welcome-email-status')
  async welcomeEmailStatus(@Request() req) {
    await this.must(req, 'SEND_EMAILS');
    return this.employeesService.welcomeEmailStatuses(req.user.companyId);
  }

  @Get('intro-email-status')
  async introEmailStatus(@Request() req) {
    await this.must(req, 'SEND_EMAILS');
    return this.employeesService.welcomeEmailStatuses(req.user.companyId, 'INTRO_EMAIL_SENT');
  }

  @Get(':id/welcome-email/history')
  async welcomeEmailHistory(@Request() req, @Param('id', ParseIntPipe) id: number) {
    await this.must(req, 'SEND_EMAILS');
    return this.employeesService.welcomeEmailHistory(req.user.companyId, id);
  }

  @Post('send-welcome-emails')
  async sendWelcomeEmails(@Request() req, @Body('employeeIds') employeeIds: number[]) {
    await this.must(req, 'SEND_EMAILS');
    if (!Array.isArray(employeeIds) || employeeIds.length === 0) {
      throw new BadRequestException('employeeIds must be a non-empty array.');
    }
    return this.employeesService.sendWelcomeEmails(req.user.companyId, employeeIds);
  }

  @Get('org-chart')
  getOrgChart(@Request() req) {
    return this.employeesService.getOrgChart(req.user.companyId, req.user.role);
  }

  @Get('ceo')
  getCeo(@Request() req) {
    return this.employeesService.findCeo(req.user.companyId);
  }

  @Post()
  async create(@Request() req, @Body() data: any) {
    await this.must(req, 'ADD', data?.role);
    return this.employeesService.create(req.user.companyId, data);
  }

  /** Begin the normal ATS offer flow for an existing trainee account. */
  @Post(':id/convert-to-employee')
  convertTrainee(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.startTraineeConversion(+id, req.user.companyId, req.user.role, data);
  }

  @Put(':id')
  async update(@Request() req, @Param('id') id: string, @Body() data: any) {
    await this.must(req, 'EDIT', data?.role);
    return this.employeesService.update(+id, req.user.companyId, data, req.user.role);
  }

  /**
   * §23. Separate from PUT :id so a commercial rate cannot ride in alongside
   * an ordinary profile edit; the service re-checks the role regardless.
   */
  @Put(':id/role-manager')
  async setRoleOrManager(@Request() req, @Param('id') id: string, @Body() data: { role?: string; managerId?: number | null }) {
    await this.must(req, 'CHANGE_ROLE', data?.role ? String(data.role).toUpperCase() : null);
    return this.employeesService.setRoleOrManager(+id, req.user.companyId, 'SUPERADMIN', req.user.sub, data, req.user.role);
  }

  @Put(':id/cost-rate')
  setCostRate(@Request() req, @Param('id') id: string, @Body('hourlyCostRate') rate: number | null) {
    return this.employeesService.setCostRate(
      +id,
      req.user.companyId,
      req.user.role,
      rate === null || rate === undefined || (rate as any) === '' ? null : Number(rate),
    );
  }

  @Delete(':id')
  async delete(@Request() req, @Param('id') id: string) {
    await this.must(req, 'DELETE');
    return this.employeesService.delete(+id, req.user.companyId);
  }

  /** Whether the signed-in person has anyone reporting to them (mobile shows My Team only then). */
  @Get('me/team-summary')
  getMyTeamSummary(@Request() req) {
    return this.employeesService.getMyTeamSummary(req.user.companyId, req.user.employeeId ?? null);
  }

  /** Profile reminder: what the signed-in person still has to upload or fill in. */
  @Get('me/profile-completeness')
  getMyProfileCompleteness(@Request() req) {
    return this.profileCompleteness.mine(req.user.companyId, req.user.employeeId ?? null);
  }

  /** "This is my first job": no UAN, experience letter or salary slip asked for. */
  @Put('me/first-job')
  setMyFirstJob(@Request() req, @Body() body: { firstJob: boolean }) {
    return this.profileCompleteness.setFirstJob(req.user.companyId, req.user.employeeId ?? null, !!body?.firstJob);
  }

  /** HR: the document lock (on/off and start date). */
  @Get('profile-completeness/lock')
  getProfileLock(@Request() req) {
    return this.profileCompleteness.getLock(req.user.companyId);
  }

  @Put('profile-completeness/lock')
  setProfileLock(@Request() req, @Body() body: { enabled?: boolean; from?: string | null }) {
    return this.profileCompleteness.setLock(req.user.companyId, req.user.role, body);
  }

  /** HR: who is excused from the document reminder and lock. */
  @Get('profile-completeness/exempt')
  getProfileExempt(@Request() req) {
    return this.profileCompleteness.listExempt(req.user.companyId, req.user.role);
  }

  @Put('profile-completeness/exempt/:employeeId')
  setProfileExempt(@Request() req, @Param('employeeId', ParseIntPipe) employeeId: number, @Body() body: { exempt: boolean }) {
    return this.profileCompleteness.setExempt(req.user.companyId, req.user.role, employeeId, !!body?.exempt);
  }

  /** HR: everyone's profile completion, with what is missing and their manager. */
  @Get('profile-completeness')
  getProfileCompletenessReport(@Request() req) {
    return this.profileCompleteness.report(req.user.companyId, req.user.role);
  }

  /** The document types, in order: one list for every upload dropdown. */
  @Get('document-types')
  async getDocumentTypes(@Request() req) {
    // From HR's document rules (16 Nov 2026); the old keys stay for callers.
    const rules = await this.profileCompleteness.getDocumentPolicy(req.user.companyId);
    const active = rules.filter((r) => r.active);
    return {
      rules,
      required: active.filter((r) => r.required === 'ALL').map((r) => r.type),
      previousEmployment: active.filter((r) => r.required === 'EXPERIENCED').map((r) => r.type),
      optional: [...active.filter((r) => r.required === 'OPTIONAL').map((r) => r.type), 'Other'],
      all: uploadTypes(rules),
    };
  }

  /** HR / Super Admin: replace the document rules (Settings → Document Requirements). */
  @Put('profile-completeness/document-policy')
  saveDocumentPolicy(@Request() req, @Body() body: { rules: unknown }) {
    return this.profileCompleteness.saveDocumentPolicy(req.user.companyId, req.user.role, body?.rules);
  }

  /** Super Admin: document waivers waiting for a decision (16 Nov 2026). */
  @Get('profile-completeness/waivers')
  getPendingWaivers(@Request() req) {
    return this.profileCompleteness.pendingWaivers(req.user.companyId, req.user.role);
  }

  @Put('profile-completeness/waivers/:waiverId')
  decideWaiver(@Request() req, @Param('waiverId', ParseIntPipe) waiverId: number, @Body() body: { action: 'APPROVE' | 'REJECT'; note?: string }) {
    return this.profileCompleteness.decideWaiver(req.user.companyId, req.user.role, req.user.employeeId ?? null, waiverId, body?.action, body?.note);
  }

  @Get(':id/document-waivers')
  getWaivers(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.profileCompleteness.listWaivers(req.user.companyId, id);
  }

  /** HR asks for a waiver; the Super Admin's is approved at once. */
  @Post(':id/document-waivers')
  requestWaiver(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { documentType: string; reason: string }) {
    return this.profileCompleteness.requestWaiver(req.user.companyId, req.user.role, req.user.employeeId ?? null, id, body?.documentType, body?.reason);
  }

  /** Super Admin / HR: switch someone's login to their office email (16 Nov 2026). */
  @Get(':id/hourly-cost')
  getHourlyCost(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.employeesService.getHourlyCost(req.user.companyId, req.user.role, id);
  }

  @Get(':id/intro-status')
  introStatus(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.employeesService.introStatus(req.user.companyId, req.user.role, id);
  }

  @Post(':id/welcome-email')
  async sendWelcome(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { force?: boolean }) {
    return this.employeesService.sendWelcome(req.user.companyId, await this.actAs(req, 'SEND_EMAILS'), req.user.sub ?? null, id, !!body?.force);
  }

  @Post(':id/intro-email')
  async sendIntro(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.employeesService.sendIntro(req.user.companyId, await this.actAs(req, 'SEND_EMAILS'), req.user.sub ?? null, id, body || {});
  }

  @Post(':id/login-email/resend')
  async resendLoginEmailNotice(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.employeesService.resendLoginEmailNotice(req.user.companyId, await this.actAs(req, 'SEND_EMAILS'), req.user.sub ?? null, id);
  }

  @Post(':id/login-email')
  async changeLoginEmail(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { email: string }) {
    return this.employeesService.changeLoginEmail(req.user.companyId, await this.actAs(req, 'SEND_EMAILS'), req.user.sub ?? null, id, body?.email);
  }

  /** Super Admin: move the shared HR login to another person (16 Nov 2026). */
  @Post(':id/handover-login')
  handoverLogin(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { toEmployeeId: number }) {
    return this.employeesService.handoverSharedLogin(req.user.companyId, req.user.role, req.user.sub ?? null, id, Number(body?.toEmployeeId));
  }

  @Get('me/profile')
  getMyProfile(@Request() req) {
    return this.employeesService.getMyProfile(req.user.companyId, req.user.sub);
  }

  @Get(':id/profile')
  async getProfile(@Request() req, @Param('id') id: string) {
    return this.employeesService.getProfile(+id, req.user.companyId, req.user.sub, req.user.role, await this.permissions.decide(req.user, 'employees', 'DOCUMENTS'));
  }

  /** Profile Activity tab (17 Nov 2026): one timeline from existing records. */
  @Get(':id/activity')
  getActivity(@Request() req, @Param('id') id: string, @Query() q: any) {
    return this.activity.getActivity(req.user.companyId, { role: req.user.role, employeeId: req.user.employeeId ?? null }, +id, {
      before: q.before, limit: q.limit ? Number(q.limit) : undefined, areas: q.areas, from: q.from, to: q.to,
    });
  }

  @Get(':id/history')
  getEmploymentHistory(@Request() req, @Param('id') id: string) {
    return this.employeesService.getEmploymentHistory(+id, req.user.companyId, req.user.sub, req.user.role);
  }

  @Put(':id/profile')
  async updateProfile(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.updateProfile(+id, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Post(':id/contacts')
  async addContact(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.addContact(+id, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Put(':id/contacts/:contactId')
  async updateContact(@Request() req, @Param('id') id: string, @Param('contactId') contactId: string, @Body() data: any) {
    return this.employeesService.updateContact(+id, +contactId, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Delete(':id/contacts/:contactId')
  async deleteContact(@Request() req, @Param('id') id: string, @Param('contactId') contactId: string) {
    return this.employeesService.deleteContact(+id, +contactId, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id));
  }

  @Post(':id/documents')
  async addDocument(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.addDocument(+id, req.user.companyId, req.user.sub, await this.actAs(req, 'DOCUMENTS', +id), data);
  }

  @Post(':id/documents/bulk')
  async addDocuments(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.addDocuments(+id, req.user.companyId, req.user.sub, await this.actAs(req, 'DOCUMENTS', +id), data);
  }

  /** { documentType } — re-file an uploaded document, e.g. one saved as "Other". */
  @Put(':id/documents/:documentId/verify')
  async verifyDocument(@Request() req, @Param('id', ParseIntPipe) id: number, @Param('documentId', ParseIntPipe) documentId: number, @Body() body: { status: string; note?: string }) {
    return this.employeesService.verifyDocument(id, documentId, req.user.companyId, req.user.sub, await this.actAs(req, 'DOCUMENTS', +id), body?.status, body?.note);
  }

  @Put(':id/documents/:documentId')
  async updateDocumentType(@Request() req, @Param('id') id: string, @Param('documentId') documentId: string, @Body() body: { documentType?: string; fileName?: string }) {
    return this.employeesService.updateDocumentType(+id, +documentId, req.user.companyId, req.user.sub, await this.actAs(req, 'DOCUMENTS', +id), body?.documentType ?? '', body?.fileName);
  }

  @Delete(':id/documents/:documentId')
  async deleteDocument(@Request() req, @Param('id') id: string, @Param('documentId') documentId: string) {
    return this.employeesService.deleteDocument(+id, +documentId, req.user.companyId, req.user.sub, await this.actAs(req, 'DOCUMENTS', +id));
  }

  @Post(':id/skills')
  async addSkill(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.addSkill(+id, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Put(':id/skills/:skillId')
  async updateSkill(@Request() req, @Param('id') id: string, @Param('skillId') skillId: string, @Body() data: any) {
    return this.employeesService.updateSkill(+id, +skillId, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Delete(':id/skills/:skillId')
  async deleteSkill(@Request() req, @Param('id') id: string, @Param('skillId') skillId: string) {
    return this.employeesService.deleteSkill(+id, +skillId, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id));
  }

  @Post(':id/resume-lines')
  async addResumeLine(@Request() req, @Param('id') id: string, @Body() data: any) {
    return this.employeesService.addResumeLine(+id, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Put(':id/resume-lines/:lineId')
  async updateResumeLine(@Request() req, @Param('id') id: string, @Param('lineId') lineId: string, @Body() data: any) {
    return this.employeesService.updateResumeLine(+id, +lineId, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id), data);
  }

  @Delete(':id/resume-lines/:lineId')
  async deleteResumeLine(@Request() req, @Param('id') id: string, @Param('lineId') lineId: string) {
    return this.employeesService.deleteResumeLine(+id, +lineId, req.user.companyId, req.user.sub, await this.actAs(req, 'EDIT', +id));
  }
}
