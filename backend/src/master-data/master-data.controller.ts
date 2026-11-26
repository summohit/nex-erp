import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, ParseIntPipe, Query, BadRequestException, ForbiddenException } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { isCompanyAdmin } from '../common/company-roles';

@Controller('master-data')
@UseGuards(AuthGuard)
export class MasterDataController {
  constructor(private prisma: PrismaService) {}

  @Get('departments')
  async getDepartments(@Request() req, @Query('activeOnly') activeOnly: string) {
    const where: any = { companyId: req.user.companyId };
    if (activeOnly === 'true') where.isActive = true;
    
    return this.prisma.department.findMany({
      where,
      orderBy: { name: 'asc' }
    });
  }

  @Get('designations')
  async getDesignations(@Request() req, @Query('activeOnly') activeOnly: string) {
    const where: any = { companyId: req.user.companyId };
    if (activeOnly === 'true') where.isActive = true;

    return this.prisma.designation.findMany({
      where,
      include: { department: true },
      orderBy: { name: 'asc' }
    });
  }

  // --- Department CRUD ---
  @Post('departments')
  async createDepartment(@Request() req, @Body() data: { name: string, defaultRole?: string, canCreateTasks?: boolean }) {
    const existing = await this.prisma.department.findFirst({
      where: {
        name: { equals: data.name, mode: 'insensitive' },
        companyId: req.user.companyId
      }
    });

    if (existing) {
      throw new BadRequestException('Department already exists');
    }

    return this.prisma.department.create({
      data: {
        name: data.name,
        companyId: req.user.companyId,
        defaultRole: data.defaultRole || 'EMPLOYEE',
        canCreateTasks: data.canCreateTasks === true
      }
    });
  }

  @Put('departments/:id')
  async updateDepartment(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { name?: string, isActive?: boolean, defaultRole?: string, canCreateTasks?: boolean }) {
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.defaultRole !== undefined) updateData.defaultRole = data.defaultRole;
    // Who may raise tasks, set here rather than inferred from the department's
    // name — see tasks/task-permissions.ts.
    if (data.canCreateTasks !== undefined) updateData.canCreateTasks = data.canCreateTasks;

    const result = await this.prisma.department.update({
      where: { id, companyId: req.user.companyId },
      data: updateData
    });

    // Cascade activation/deactivation to child designations
    if (data.isActive !== undefined) {
      await this.prisma.designation.updateMany({
        where: { departmentId: id, companyId: req.user.companyId },
        data: { isActive: data.isActive }
      });
    }

    return result;
  }

  @Get('departments/:id/role-mismatches')
  async getDepartmentRoleMismatches(@Request() req, @Param('id', ParseIntPipe) id: number, @Query('role') role: string) {
    if (!role) throw new BadRequestException('role query param is required');

    const employees = await this.prisma.employee.findMany({
      where: { departmentId: id, companyId: req.user.companyId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        user: { select: { id: true, email: true, role: true } }
      }
    });

    return employees
      .filter(e => e.user.role !== role)
      .map(e => ({ employeeId: e.id, firstName: e.firstName, lastName: e.lastName, email: e.user.email, currentRole: e.user.role }));
  }

  @Post('departments/:id/sync-roles')
  async syncDepartmentRoles(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { role: string, employeeIds: number[] }) {
    if (!data.role || !Array.isArray(data.employeeIds) || data.employeeIds.length === 0) {
      throw new BadRequestException('role and a non-empty employeeIds array are required');
    }

    const employees = await this.prisma.employee.findMany({
      where: { id: { in: data.employeeIds }, departmentId: id, companyId: req.user.companyId },
      select: { userId: true }
    });

    if (employees.length === 0) {
      return { updatedCount: 0 };
    }

    const result = await this.prisma.user.updateMany({
      where: { id: { in: employees.map(e => e.userId) } },
      data: { role: data.role }
    });

    return { updatedCount: result.count };
  }

  @Delete('departments/:id')
  async deleteDepartment(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.department.delete({
      where: { id, companyId: req.user.companyId }
    });
  }

  // --- Designation CRUD ---
  @Post('designations')
  async createDesignation(@Request() req, @Body() data: { name: string, departmentId: number, canEditProfiles?: boolean }) {
    return this.prisma.designation.create({
      data: {
        name: data.name,
        departmentId: data.departmentId ? Number(data.departmentId) : null,
        companyId: req.user.companyId,
        canEditProfiles: data.canEditProfiles || false
      }
    });
  }

  @Put('designations/:id')
  async updateDesignation(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { name?: string, departmentId?: number, isActive?: boolean, canEditProfiles?: boolean }) {
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.departmentId !== undefined) updateData.departmentId = data.departmentId ? Number(data.departmentId) : null;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.canEditProfiles !== undefined) updateData.canEditProfiles = data.canEditProfiles;

    return this.prisma.designation.update({
      where: { id, companyId: req.user.companyId },
      data: updateData
    });
  }

  @Delete('designations/:id')
  async deleteDesignation(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.designation.delete({
      where: { id, companyId: req.user.companyId }
    });
  }

  // --- Branch CRUD ---
  @Get('branches')
  async getBranches(@Request() req) {
    return this.prisma.branch.findMany({
      where: { companyId: req.user.companyId },
      orderBy: { name: 'asc' }
    });
  }

  @Post('branches')
  async createBranch(@Request() req, @Body() data: any) {
    return this.prisma.branch.create({
      data: {
        name: data.name,
        address: data.address,
        startTime: data.startTime,
        endTime: data.endTime,
        latitude: data.latitude,
        longitude: data.longitude,
        weeklyOffs: data.weeklyOffs,
        isActive: data.isActive !== undefined ? data.isActive : true,
        companyId: req.user.companyId,
      }
    });
  }

  @Put('branches/:id')
  async updateBranch(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: any) {
    return this.prisma.branch.update({
      where: { id, companyId: req.user.companyId },
      data: {
        name: data.name,
        address: data.address,
        startTime: data.startTime,
        endTime: data.endTime,
        latitude: data.latitude,
        longitude: data.longitude,
        weeklyOffs: data.weeklyOffs,
        isActive: data.isActive,
      }
    });
  }

  @Delete('branches/:id')
  async deleteBranch(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.branch.delete({
      where: { id, companyId: req.user.companyId }
    });
  }

  // --- Leave Type CRUD ---
  @Get('leave-types')
  async getLeaveTypes(@Request() req) {
    return this.prisma.leaveType.findMany({
      where: { companyId: req.user.companyId },
      orderBy: { name: 'asc' }
    });
  }

  @Post('leave-types')
  async createLeaveType(@Request() req, @Body() data: any) {
    return this.prisma.leaveType.create({
      data: {
        name: data.name,
        description: data.description,
        defaultDays: data.defaultDays,
        isPaid: data.isPaid,
        allowHalfDay: data.allowHalfDay !== undefined ? data.allowHalfDay : true,
        encashable: data.encashable,
        encashmentLimit: data.encashmentLimit,
        companyId: req.user.companyId,
      }
    });
  }

  @Put('leave-types/:id')
  async updateLeaveType(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: any) {
    return this.prisma.leaveType.update({
      where: { id, companyId: req.user.companyId },
      data: {
        name: data.name,
        description: data.description,
        defaultDays: data.defaultDays,
        isPaid: data.isPaid,
        allowHalfDay: data.allowHalfDay,
        encashable: data.encashable,
        encashmentLimit: data.encashmentLimit,
      }
    });
  }

  @Delete('leave-types/:id')
  async deleteLeaveType(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.leaveType.delete({
      where: { id, companyId: req.user.companyId }
    });
  }

  // --- Task Type CRUD ---
  // The business meaning of a task (Call, Site Visit, Documentation), kept as
  // master data so the vocabulary can change without a deploy. Distinct from
  // Issue.type, which is EPIC/STORY/TASK/BUG and drives board behaviour.
  @Get('task-types')
  async getTaskTypes(@Request() req, @Query('activeOnly') activeOnly?: string) {
    return this.prisma.taskType.findMany({
      where: {
        companyId: req.user.companyId,
        ...(activeOnly === 'true' ? { isActive: true } : {}),
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  @Post('task-types')
  async createTaskType(@Request() req, @Body() data: { name: string; position?: number }) {
    if (!data?.name?.trim()) throw new BadRequestException('A task type needs a name');
    const existing = await this.prisma.taskType.findFirst({
      where: { name: { equals: data.name.trim(), mode: 'insensitive' }, companyId: req.user.companyId },
    });
    if (existing) throw new BadRequestException('That task type already exists');

    return this.prisma.taskType.create({
      data: {
        name: data.name.trim(),
        position: Number(data.position) || 0,
        companyId: req.user.companyId,
      },
    });
  }

  @Put('task-types/:id')
  async updateTaskType(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { name?: string; isActive?: boolean; position?: number },
  ) {
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.position !== undefined) updateData.position = Number(data.position) || 0;

    return this.prisma.taskType.update({
      where: { id, companyId: req.user.companyId },
      data: updateData,
    });
  }

  @Delete('task-types/:id')
  async deleteTaskType(@Request() req, @Param('id', ParseIntPipe) id: number) {
    // A type that tasks already carry is the truth about those tasks. Hide it
    // from new ones rather than rewriting history by deleting it.
    const inUse = await this.prisma.issue.count({
      where: { taskTypeId: id, companyId: req.user.companyId },
    });
    if (inUse > 0) {
      return this.prisma.taskType.update({
        where: { id, companyId: req.user.companyId },
        data: { isActive: false },
      });
    }
    return this.prisma.taskType.delete({ where: { id, companyId: req.user.companyId } });
  }

  // --- Interview rounds (26 Nov 2026, point 12) ---
  // The round names offered when scheduling an interview, one list for every
  // job. The first read fills in a sensible starter list.
  private static readonly DEFAULT_ROUNDS = ['HR Round', 'Technical Round 1', 'Technical Round 2', 'Managerial Round', 'Final Round'];

  @Get('interview-rounds')
  async getInterviewRounds(@Request() req, @Query('activeOnly') activeOnly?: string) {
    const companyId = req.user.companyId;
    if ((await this.prisma.interviewRound.count({ where: { companyId } })) === 0) {
      await this.prisma.interviewRound.createMany({
        data: MasterDataController.DEFAULT_ROUNDS.map((name, i) => ({ name, position: i + 1, companyId })),
        skipDuplicates: true,
      });
    }
    return this.prisma.interviewRound.findMany({
      where: { companyId, ...(activeOnly === 'true' ? { isActive: true } : {}) },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  @Post('interview-rounds')
  async createInterviewRound(@Request() req, @Body() data: { name: string; position?: number }) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only a Super Admin can change interview rounds');
    if (!data?.name?.trim()) throw new BadRequestException('A round needs a name');
    const existing = await this.prisma.interviewRound.findFirst({
      where: { name: { equals: data.name.trim(), mode: 'insensitive' }, companyId: req.user.companyId },
    });
    if (existing) throw new BadRequestException('That round already exists');
    return this.prisma.interviewRound.create({
      data: { name: data.name.trim(), position: Number(data.position) || 0, companyId: req.user.companyId },
    });
  }

  @Put('interview-rounds/:id')
  async updateInterviewRound(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { name?: string; isActive?: boolean; position?: number },
  ) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only a Super Admin can change interview rounds');
    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.position !== undefined) updateData.position = Number(data.position) || 0;
    return this.prisma.interviewRound.update({ where: { id, companyId: req.user.companyId }, data: updateData });
  }

  @Delete('interview-rounds/:id')
  async deleteInterviewRound(@Request() req, @Param('id', ParseIntPipe) id: number) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only a Super Admin can change interview rounds');
    // Past interviews keep their round name as text, so deleting is safe.
    return this.prisma.interviewRound.delete({ where: { id, companyId: req.user.companyId } });
  }

  // --- Project Phase CRUD (§8) ---
  //
  // Deliberately identical in shape to task-types above. Both are a named,
  // orderable, soft-disableable list a company manages for itself, and a task
  // form reads both the same way.

  @Get('project-phases')
  async getProjectPhases(@Request() req, @Query('activeOnly') activeOnly?: string) {
    return this.prisma.projectPhase.findMany({
      where: {
        companyId: req.user.companyId,
        ...(activeOnly === 'true' ? { isActive: true } : {}),
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  @Post('project-phases')
  async createProjectPhase(@Request() req, @Body() data: { name: string; position?: number }) {
    if (!data?.name?.trim()) throw new BadRequestException('A phase needs a name');
    const existing = await this.prisma.projectPhase.findFirst({
      where: { name: { equals: data.name.trim(), mode: 'insensitive' }, companyId: req.user.companyId },
    });
    if (existing) throw new BadRequestException('That phase already exists');

    return this.prisma.projectPhase.create({
      data: {
        name: data.name.trim(),
        position: Number(data.position) || 0,
        companyId: req.user.companyId,
      },
    });
  }

  @Put('project-phases/:id')
  async updateProjectPhase(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { name?: string; isActive?: boolean; position?: number },
  ) {
    const updateData: any = {};
    if (data.name !== undefined) {
      const name = data.name.trim();
      if (!name) throw new BadRequestException('A phase needs a name');
      // Renaming onto another phase's name would trip the unique constraint
      // as a 500; refuse it here with something the form can show.
      const clash = await this.prisma.projectPhase.findFirst({
        where: {
          name: { equals: name, mode: 'insensitive' },
          companyId: req.user.companyId,
          NOT: { id },
        },
      });
      if (clash) throw new BadRequestException('Another phase already has that name');
      updateData.name = name;
    }
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.position !== undefined) updateData.position = Number(data.position) || 0;

    return this.prisma.projectPhase.update({
      where: { id, companyId: req.user.companyId },
      data: updateData,
    });
  }

  @Delete('project-phases/:id')
  async deleteProjectPhase(@Request() req, @Param('id', ParseIntPipe) id: number) {
    // A phase tasks already carry is the truth about those tasks. Hide it from
    // new ones rather than rewriting history by deleting it.
    const inUse = await this.prisma.issue.count({
      where: { phaseId: id, companyId: req.user.companyId },
    });
    if (inUse > 0) {
      return this.prisma.projectPhase.update({
        where: { id, companyId: req.user.companyId },
        data: { isActive: false },
      });
    }
    return this.prisma.projectPhase.delete({ where: { id, companyId: req.user.companyId } });
  }

  // --- Visit Location CRUD (§PB10) ---
  //
  // The sites a field visit can be raised against. Same shape as project
  // phases above, plus coordinates: a trip's location is pinned on a map and
  // those coordinates decide whether somebody clocking in there counts as on
  // site, which is why this is master data and not free text.

  @Get('visit-locations')
  async getVisitLocations(@Request() req, @Query('activeOnly') activeOnly?: string) {
    return this.prisma.visitLocation.findMany({
      where: {
        companyId: req.user.companyId,
        ...(activeOnly === 'true' ? { isActive: true } : {}),
      },
      include: { leadContact: { select: { id: true, name: true, companyName: true } } },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  @Post('visit-locations')
  async createVisitLocation(
    @Request() req,
    @Body() data: {
      name: string; address?: string; latitude?: number; longitude?: number;
      leadContactId?: number; position?: number;
    },
  ) {
    if (!isCompanyAdmin(req.user.role)) {
      throw new ForbiddenException('Only an administrator can add visit locations directly');
    }
    if (!data?.name?.trim()) throw new BadRequestException('A location needs a name');
    const existing = await this.prisma.visitLocation.findFirst({
      where: { name: { equals: data.name.trim(), mode: 'insensitive' }, companyId: req.user.companyId },
    });
    if (existing) throw new BadRequestException('That location already exists');

    return this.prisma.visitLocation.create({
      data: {
        name: data.name.trim(),
        address: data.address?.trim() || null,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        leadContactId: data.leadContactId ?? null,
        position: data.position ?? 0,
        companyId: req.user.companyId,
      },
    });
  }

  @Put('visit-locations/:id')
  async updateVisitLocation(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: {
      name?: string; address?: string; latitude?: number; longitude?: number;
      leadContactId?: number | null; isActive?: boolean; position?: number;
    },
  ) {
    if (!isCompanyAdmin(req.user.role)) {
      throw new ForbiddenException('Only an administrator can update visit locations');
    }
    const updateData: any = {};
    if (data.name !== undefined) {
      if (!data.name.trim()) throw new BadRequestException('A location needs a name');
      updateData.name = data.name.trim();
    }
    if (data.address !== undefined) updateData.address = data.address?.trim() || null;
    if (data.latitude !== undefined) updateData.latitude = data.latitude ?? null;
    if (data.longitude !== undefined) updateData.longitude = data.longitude ?? null;
    if (data.leadContactId !== undefined) updateData.leadContactId = data.leadContactId ?? null;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.position !== undefined) updateData.position = data.position;

    return this.prisma.visitLocation.update({
      where: { id, companyId: req.user.companyId },
      data: updateData,
    });
  }

  @Delete('visit-locations/:id')
  async deleteVisitLocation(@Request() req, @Param('id', ParseIntPipe) id: number) {
    if (!isCompanyAdmin(req.user.role)) {
      throw new ForbiddenException('Only an administrator can remove visit locations');
    }
    // A location past visits were raised against is the truth about where
    // those people went. Hide it from new trips rather than rewriting that.
    const inUse = await this.prisma.fieldVisitRequest.count({
      where: { visitLocationId: id, companyId: req.user.companyId },
    });
    if (inUse > 0) {
      return this.prisma.visitLocation.update({
        where: { id, companyId: req.user.companyId },
        data: { isActive: false },
      });
    }
    return this.prisma.visitLocation.delete({ where: { id, companyId: req.user.companyId } });
  }

  // --- Default Project Task CRUD (§1) ---
  //
  // The tasks every new project starts with. Same shape as project phases
  // above, plus a description, because these become real task descriptions.

  @Get('default-project-tasks')
  async getDefaultProjectTasks(@Request() req, @Query('activeOnly') activeOnly?: string) {
    return this.prisma.defaultProjectTask.findMany({
      where: {
        companyId: req.user.companyId,
        ...(activeOnly === 'true' ? { isActive: true } : {}),
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  @Post('default-project-tasks')
  async createDefaultProjectTask(
    @Request() req,
    @Body() data: { name: string; description?: string; position?: number },
  ) {
    if (!data?.name?.trim()) throw new BadRequestException('A default task needs a name');
    const existing = await this.prisma.defaultProjectTask.findFirst({
      where: { name: { equals: data.name.trim(), mode: 'insensitive' }, companyId: req.user.companyId },
    });
    if (existing) throw new BadRequestException('That default task already exists');

    return this.prisma.defaultProjectTask.create({
      data: {
        name: data.name.trim(),
        description: data.description?.trim() || null,
        position: Number(data.position) || 0,
        companyId: req.user.companyId,
      },
    });
  }

  @Put('default-project-tasks/:id')
  async updateDefaultProjectTask(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { name?: string; description?: string; isActive?: boolean; position?: number },
  ) {
    const updateData: any = {};
    if (data.name !== undefined) {
      const name = data.name.trim();
      if (!name) throw new BadRequestException('A default task needs a name');
      const clash = await this.prisma.defaultProjectTask.findFirst({
        where: {
          name: { equals: name, mode: 'insensitive' },
          companyId: req.user.companyId,
          NOT: { id },
        },
      });
      if (clash) throw new BadRequestException('Another default task already has that name');
      updateData.name = name;
    }
    if (data.description !== undefined) updateData.description = data.description?.trim() || null;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.position !== undefined) updateData.position = Number(data.position) || 0;

    return this.prisma.defaultProjectTask.update({
      where: { id, companyId: req.user.companyId },
      data: updateData,
    });
  }

  @Delete('default-project-tasks/:id')
  async deleteDefaultProjectTask(@Request() req, @Param('id', ParseIntPipe) id: number) {
    // Safe to delete outright, unlike task types and phases: nothing points at
    // this row. The tasks it produced are ordinary tasks that carry their own
    // copy of the name and description, so removing the template leaves the
    // work already created by it untouched.
    return this.prisma.defaultProjectTask.delete({
      where: { id, companyId: req.user.companyId },
    });
  }

  // --- Holiday CRUD ---
  @Get('holidays')
  async getHolidays(@Request() req) {
    return this.prisma.holiday.findMany({
      where: { companyId: req.user.companyId },
      orderBy: { date: 'asc' }
    });
  }

  @Post('holidays')
  async createHoliday(@Request() req, @Body() data: any) {
    if (!data.name || data.name.trim().length === 0) {
      throw new BadRequestException('Holiday name is required');
    }
    if (data.name.length > 100) {
      throw new BadRequestException('Holiday name cannot exceed 100 characters');
    }
    if (!data.date || isNaN(Date.parse(data.date))) {
      throw new BadRequestException('Holiday date is required and must be valid');
    }
    return this.prisma.holiday.create({
      data: {
        name: data.name,
        date: new Date(data.date),
        companyId: req.user.companyId,
        isOptional: !!data.isOptional,
      }
    });
  }

  @Post('holidays/seed')
  async seedHolidays(@Request() req, @Body() data: { holidays: { name: string, date: string }[] }) {
    if (!data.holidays || data.holidays.length === 0) return { success: false };
    const createPromises = data.holidays.map(h => this.prisma.holiday.create({
      data: {
        name: h.name,
        date: new Date(h.date),
        companyId: req.user.companyId
      }
    }));
    await Promise.all(createPromises);
    return { success: true, count: data.holidays.length };
  }

  @Put('holidays/:id')
  async updateHoliday(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { name?: string, date?: string, isOptional?: boolean }) {
    const updateData: any = {};
    if (data.isOptional !== undefined) updateData.isOptional = !!data.isOptional;
    if (data.name !== undefined) {
      if (data.name.trim().length === 0) throw new BadRequestException('Holiday name cannot be empty');
      if (data.name.length > 100) throw new BadRequestException('Holiday name cannot exceed 100 characters');
      updateData.name = data.name;
    }
    if (data.date !== undefined) {
      if (isNaN(Date.parse(data.date))) throw new BadRequestException('Invalid date provided');
      updateData.date = new Date(data.date);
    }

    return this.prisma.holiday.update({
      where: { id, companyId: req.user.companyId },
      data: updateData
    });
  }

  @Delete('holidays/:id')
  async deleteHoliday(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.holiday.delete({
      where: { id, companyId: req.user.companyId }
    });
  }

  // --- Blackout Date CRUD ---
  @Get('blackout-dates')
  async getBlackoutDates(@Request() req) {
    return this.prisma.blackoutDate.findMany({
      where: { companyId: req.user.companyId },
      orderBy: { date: 'asc' }
    });
  }

  @Post('blackout-dates')
  async createBlackoutDate(@Request() req, @Body() data: { date: string, reason: string, departmentId?: number }) {
    return this.prisma.blackoutDate.create({
      data: {
        date: new Date(data.date),
        reason: data.reason,
        departmentId: data.departmentId ? Number(data.departmentId) : null,
        companyId: req.user.companyId,
      }
    });
  }

  @Put('blackout-dates/:id')
  async updateBlackoutDate(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { date?: string, reason?: string, departmentId?: number }) {
    const updateData: any = {};
    if (data.date !== undefined) updateData.date = new Date(data.date);
    if (data.reason !== undefined) updateData.reason = data.reason;
    if (data.departmentId !== undefined) updateData.departmentId = data.departmentId ? Number(data.departmentId) : null;

    return this.prisma.blackoutDate.update({
      where: { id, companyId: req.user.companyId },
      data: updateData
    });
  }

  @Delete('blackout-dates/:id')
  async deleteBlackoutDate(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.blackoutDate.delete({
      where: { id, companyId: req.user.companyId }
    });
  }

  // --- Shift Rotation CRUD ---
  @Get('shift-rotations')
  async getShiftRotations(@Request() req) {
    return this.prisma.shiftRotation.findMany({
      where: { companyId: req.user.companyId },
      include: { employees: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' }
    });
  }

  @Post('shift-rotations')
  async createShiftRotation(@Request() req, @Body() data: any) {
    return this.prisma.shiftRotation.create({
      data: {
        name: data.name,
        description: data.description,
        rotationType: data.rotationType,
        shiftIds: data.shiftIds, // Should be a JSON string like "[1,2]"
        companyId: req.user.companyId,
        employees: data.employeeIds ? {
          connect: data.employeeIds.map((id: number) => ({ id }))
        } : undefined
      },
      include: { employees: true }
    });
  }

  @Put('shift-rotations/:id')
  async updateShiftRotation(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: any) {
    return this.prisma.shiftRotation.update({
      where: { id, companyId: req.user.companyId },
      data: {
        name: data.name,
        description: data.description,
        rotationType: data.rotationType,
        shiftIds: data.shiftIds,
        employees: data.employeeIds ? {
          set: data.employeeIds.map((id: number) => ({ id }))
        } : undefined
      },
      include: { employees: true }
    });
  }

  @Delete('shift-rotations/:id')
  async deleteShiftRotation(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.prisma.shiftRotation.delete({
      where: { id, companyId: req.user.companyId }
    });
  }
}
