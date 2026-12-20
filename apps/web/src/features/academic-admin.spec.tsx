import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AcademicApiError,
  type AcademicApiClient,
} from '@/api/academic-client';
import type { TrustedCurrentSession } from '@/auth/current-session';
import type { SaveCourseRolloverDraft } from '@edupay/contracts';
import { IdentitySessionContext } from '@/auth/session-context';
import type { IdentitySessionContextValue } from '@/auth/session-provider';
import { AcademicAdminScreen } from '@/features/academic-admin';

vi.mock('next/navigation', () => ({
  usePathname: () => '/administracion/estructura',
  useRouter: () => ({ push: () => undefined }),
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  // Matrículas keeps its section in the address; reset it between tests.
  window.history.replaceState(null, '', '/');
});

const id = '00000000-0000-4000-8000-000000000001';
const id2 = '00000000-0000-4000-8000-000000000002';
const id3 = '00000000-0000-4000-8000-000000000003';
const id4 = '00000000-0000-4000-8000-000000000004';
const id5 = '00000000-0000-4000-8000-000000000005';
const id6 = '00000000-0000-4000-8000-000000000006';
const timestamp = '2026-08-08T12:00:00+00:00';

type AcademicYearsPage = Awaited<
  ReturnType<AcademicApiClient['listAcademicYears']>
>;
type CoursesPage = Awaited<ReturnType<AcademicApiClient['listCourses']>>;
type StudentsPage = Awaited<ReturnType<AcademicApiClient['listStudents']>>;
type TeachersPage = Awaited<ReturnType<AcademicApiClient['listTeachers']>>;
type SubjectsPage = Awaited<ReturnType<AcademicApiClient['listSubjects']>>;
type CourseSubjectsPage = Awaited<
  ReturnType<AcademicApiClient['listCourseSubjects']>
>;
type AcademicPreparation = Awaited<
  ReturnType<AcademicApiClient['getAcademicPreparationStatus']>
>;

const year = {
  id,
  label: '2026',
  startDate: '2026-03-01',
  endDate: '2026-12-31',
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const course = {
  id,
  academicYearId: id,
  source: 'MANUAL',
  externalReference: null,
  label: '7º Básico A',
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const draft2027 = {
  ...year,
  id: id6,
  label: '2027',
  startDate: '2027-03-01',
  endDate: '2027-12-15',
  status: 'DRAFT' as const,
};

const academicPreparation = {
  scope: 'ACADEMIC_BASE' as const,
  status: 'READY' as const,
  ready: true,
  evaluatedAt: timestamp,
  academicYears: {
    total: 1,
    active: 1,
    draft: 0,
    selectedActiveYearId: id,
  },
  courses: {
    activeInSelectedYear: 1,
    draftInSelectedYear: 0,
  },
  checks: [
    {
      code: 'ACADEMIC_YEAR' as const,
      status: 'READY' as const,
      action: null,
      message: 'Hay un único año académico activo.',
    },
    {
      code: 'COURSES' as const,
      status: 'READY' as const,
      action: null,
      message: 'Hay cursos activos en el año académico seleccionado.',
    },
  ],
};

const subject1 = {
  id,
  name: 'Lenguaje y Comunicación',
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const subject2 = {
  id: id2,
  name: 'Matemática',
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const courseSubject1 = {
  id,
  courseId: id,
  subjectId: id,
  defaultForCourse: true,
  sortOrder: 0,
  status: 'ACTIVE' as const,
  course,
  subject: subject1,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const teacher1 = {
  id,
  identityUserId: null,
  source: 'MANUAL',
  externalReference: null,
  firstName: 'Gabriela',
  lastName: 'Mistral',
  email: 'gabriela@colegio.cl',
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const studentEduPay = {
  id,
  identityUserId: null,
  source: 'EDUPAY',
  externalReference: 'STU-001',
  firstName: 'Claudio',
  lastName: 'Arrau',
  email: null,
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const studentManual = {
  id: id2,
  identityUserId: 'usr-identity-123',
  source: 'MANUAL',
  externalReference: null,
  firstName: 'Violeta',
  lastName: 'Parra',
  email: 'violeta@musica.cl',
  status: 'ACTIVE' as const,
  createdAt: timestamp,
  updatedAt: timestamp,
};

function adminClient(
  overrides: Partial<AcademicApiClient> = {},
): AcademicApiClient {
  return {
    listAcademicYears: vi.fn(async () => ({ items: [year], nextCursor: null })),
    listCourses: vi.fn(async () => ({ items: [course], nextCursor: null })),
    getAcademicPreparationStatus: vi.fn(async () => academicPreparation),
    listStudents: vi.fn(
      async (
        _search?: string,
        _cursor?: string,
        _status?: string,
        academicYearId?: string,
      ) => ({
        items: academicYearId
          ? [
              {
                ...studentEduPay,
                yearEnrollment: {
                  enrollmentId: 'synthetic-enrollment',
                  courseId: id,
                  courseLabel: '7º Básico A',
                },
              },
              { ...studentManual, yearEnrollment: null },
            ]
          : [studentEduPay, studentManual],
        nextCursor: null,
      }),
    ),
    listTeachers: vi.fn(async () => ({ items: [teacher1], nextCursor: null })),
    listSubjects: vi.fn(async () => ({
      items: [subject1, subject2],
      nextCursor: null,
    })),
    listCourseSubjects: vi.fn(async () => ({
      items: [courseSubject1],
      nextCursor: null,
    })),
    getCourseRoster: vi.fn(async () => ({
      items: [],
      nextCursor: null,
      totalCount: 0,
    })),
    getCourseRosterSummary: vi.fn(async () => ({
      sourceCourseId: id,
      fingerprint: 'a'.repeat(64),
      totalCount: 0,
      sourceManagedCount: 0,
      operationAllowed: true,
      maxRosterCount: 10_000,
    })),
    getAcademicYearOverview: vi.fn(async (yearId: string) => ({
      academicYearId: yearId,
      courses: { draft: 0, active: 12, archived: 1 },
      activeEnrollments: 242,
      sourceManagedActiveEnrollments: 241,
      paymentConfirmation: {
        confirmed: 200,
        pendingPayment: 20,
        paymentReview: 2,
        unset: 20,
      },
      activeTeachers: 18,
      identificationPendingStudents: 3,
      inconsistentEnrollments: 0,
    })),
    copyAcademicYearCourses: vi.fn(
      async (
        targetId: string,
        input: { sourceAcademicYearId: string; dryRun?: boolean },
      ) => ({
        sourceAcademicYearId: input.sourceAcademicYearId,
        targetAcademicYearId: targetId,
        dryRun: input.dryRun ?? false,
        toCreate: ['1° Básico A', '2° Básico A'],
        alreadyPresent: ['Kínder'],
        createdCount: input.dryRun ? 0 : 2,
      }),
    ),
    listInconsistentEnrollments: vi.fn(async () => ({
      items: [],
      nextCursor: null,
      totalCount: 0,
    })),
    deactivateEnrollment: vi.fn(async (enrollmentId: string) => ({
      id: enrollmentId,
      studentId: id2,
      courseId: id,
      source: 'MANUAL',
      externalReference: null,
      status: 'INACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    getAssignedTeachers: vi.fn(async () => [
      {
        id: 'assign-1',
        courseSubjectId: id,
        teacherId: id,
        status: 'ACTIVE',
        teacher: teacher1,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ]),
    createSubject: vi.fn(async (input) => ({
      id: 'new-sub',
      name: input.name,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    updateSubject: vi.fn(async (subId, input) => ({
      id: subId,
      name: input.name ?? 'Subject',
      status: input.status ?? ('ACTIVE' as const),
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    createCourseSubject: vi.fn(async (input) => ({
      id: 'new-cs',
      courseId: input.courseId,
      subjectId: input.subjectId,
      defaultForCourse: input.defaultForCourse ?? true,
      sortOrder: input.sortOrder ?? 0,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    updateCourseSubject: vi.fn(async (csId, input) => ({
      id: csId,
      courseId: id,
      subjectId: id,
      defaultForCourse: input.defaultForCourse ?? true,
      sortOrder: input.sortOrder ?? 0,
      status: input.status ?? ('ACTIVE' as const),
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    assignCourseSubjectTeachers: vi.fn(async () => []),
    deactivateTeacherAssignment: vi.fn(async () => {}),
    createTeacher: vi.fn(async (input) => ({
      id: 'new-teach',
      identityUserId: null,
      source: 'MANUAL',
      externalReference: null,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email ?? null,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    updateTeacher: vi.fn(async (teachId, input) => ({
      id: teachId,
      identityUserId: null,
      source: 'MANUAL',
      externalReference: null,
      firstName: input.firstName ?? 'Teach',
      lastName: input.lastName ?? 'Teach',
      email: input.email ?? null,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    createStudent: vi.fn(async (input) => ({
      id: 'new-stu',
      identityUserId: null,
      source: 'MANUAL',
      externalReference: null,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email ?? null,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    getStudentDetails: vi.fn(async (studentId) => ({
      ...(studentId === id ? studentEduPay : studentManual),
      id: studentId,
      nationalIdType: null,
      nationalId: null,
    })),
    updateStudent: vi.fn(async (stuId, input) => ({
      id: stuId,
      identityUserId: null,
      source: 'MANUAL',
      externalReference: null,
      firstName: input.firstName ?? 'Student',
      lastName: input.lastName ?? 'Student',
      email: input.email ?? null,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    enrollStudent: vi.fn(async () => ({
      id: 'enr-1',
      courseId: id,
      studentId: id,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    directlyEnrollStudent: vi.fn(async () => ({
      id: 'dir-1',
      courseSubjectId: id,
      studentId: id,
      status: 'ACTIVE' as const,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    getSyncStatus: vi.fn(async () => ({
      source: 'EDUPAY' as const,
      configured: true,
      configuration: {
        sourceTenantId: 'colegio-conquistadores',
        academicYearId: id,
        academicYearLabel: '2026',
        enabled: true,
      },
      lastIncrementalSuccessAt: null,
      lastFullSuccessAt: null,
      lastRun: null,
      currentConflictCount: 0,
    })),
    getStorageUsage: vi.fn(async () => ({
      tenantId: 'colegio-conquistadores',
      allocationPercentage: 12,
      fileCount: 45,
      blobCount: 45,
      usedBytes: 120_000_000,
      reservedBytes: 0,
      availableBytes: 880_000_000,
      quotaBytes: 1_000_000_000,
      state: 'NORMAL' as const,
    })),
    getStoragePolicy: vi.fn(async () => ({
      maxFileSizeBytes: 10_000_000,
      allowedExtensions: ['.pdf', '.docx', '.png'],
      tenantQuotaBytes: 1_000_000_000,
    })),
    ...overrides,
  } as unknown as AcademicApiClient;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function sessionForTenant(tenantId: string): TrustedCurrentSession {
  return {
    displayName: `Admin ${tenantId}`,
    identityUserId: `user-${tenantId}`,
    membershipId: `membership-${tenantId}`,
    roles: ['TENANT_ADMIN'],
    roleLabel: 'Administración académica',
    tenantDisplayName: tenantId,
    tenantId,
    workspace: 'tenant-admin',
  };
}

function sessionContext(
  session: TrustedCurrentSession,
): IdentitySessionContextValue {
  return {
    status: 'authenticated',
    session,
    memberships: [],
    login: async () => session,
    logout: async () => undefined,
    refresh: async () => null,
    retryBootstrap: async () => undefined,
    switchMembership: async () => session,
    provisionMembership: vi.fn(),
    inviteMembership: vi.fn(),
    createActivationChallenge: vi.fn(),
  } as unknown as IdentitySessionContextValue;
}

describe('Academic admin screens', () => {
  it('renders Inicio with what to do now and the system status', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="overview" />);
    expect(await screen.findByRole('heading', { name: 'Inicio' })).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Qué hacer ahora' }),
    ).toBeTruthy();
    expect(await screen.findByText('Sin pendientes para 2026.')).toBeTruthy();
    const frequent = screen.getByRole('navigation', {
      name: 'Tareas frecuentes',
    });
    expect(
      within(frequent)
        .getByRole('link', { name: /Incorporar alumno nuevo/ })
        .getAttribute('href'),
    ).toBe('/administracion/matriculas?seccion=incorporar');
    expect(
      within(frequent)
        .getByRole('link', { name: /Avance anual/ })
        .getAttribute('href'),
    ).toBe('/administracion/matriculas?seccion=avance');

    // A ready preparation, sync and storage live in the system status.
    expect(screen.getByText('Estado del sistema')).toBeTruthy();
    expect(
      await screen.findByRole('heading', {
        name: 'Preparación académica base',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Estructura base preparada')).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Sincronización EduPay' }),
    ).toBeTruthy();
    expect(screen.getByText(/colegio-conquistadores/)).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Almacenamiento del tenant' }),
    ).toBeTruthy();
    expect(screen.getByText('12%')).toBeTruthy();
  });

  it('lists the pending work of the year in context with links to resolve it', async () => {
    const withoutSubjects = { ...course, id: id2, label: '8º Básico B' };
    const draftCourse = {
      ...course,
      id: id3,
      label: '8º Básico C',
      status: 'DRAFT' as const,
    };
    const client = adminClient({
      listCourses: vi.fn(async () => ({
        items: [course, withoutSubjects, draftCourse],
        nextCursor: null,
      })),
      listInconsistentEnrollments: vi.fn(async () => ({
        items: [],
        nextCursor: null,
        totalCount: 3,
      })),
    });
    render(<AcademicAdminScreen api={client} view="overview" />);

    // Wait for the shared data first; the review count loads after it.
    await screen.findByRole('heading', { name: 'Qué hacer ahora' });
    expect(await screen.findByText('3 matrículas por revisar')).toBeTruthy();
    expect(screen.getByText('2 cursos de 2026 sin asignaturas')).toBeTruthy();
    expect(screen.getByText('1 curso de 2026 en borrador')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Revisar matrículas' })
        .getAttribute('href'),
    ).toBe('/administracion/matriculas?seccion=revisar');
    expect(
      screen
        .getAllByRole('link', { name: 'Revisar cursos' })[0]
        ?.getAttribute('href'),
    ).toBe('/administracion/estructura');
    expect(screen.queryByText(/Sin pendientes/)).toBeNull();
  });

  it('does not show READY when preparation status cannot be queried', async () => {
    const client = adminClient({
      getAcademicPreparationStatus: vi.fn(async () => {
        throw new AcademicApiError({
          code: 'REQUEST_FAILED',
          details: [],
          message: 'status unavailable',
          requestId: 'req-preparation',
          status: 503,
        });
      }),
    });
    render(<AcademicAdminScreen api={client} view="overview" />);

    expect(
      await screen.findByText('No pudimos validar la estructura base'),
    ).toBeTruthy();
    expect(screen.queryByText('Estructura base preparada')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Reintentar validación' }),
    ).toBeTruthy();
  });

  it('renders Cursos with the courses of the year, the years and the catalog', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="structure" />);
    expect(
      await screen.findByRole('heading', { name: 'Cursos de 2026' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: '7º Básico A', level: 3 }),
    ).toBeTruthy();
    // The detail opens on the course roster.
    await waitFor(() => expect(client.getCourseRoster).toHaveBeenCalled());
    expect(
      screen
        .getByRole('tab', { name: 'Alumnos' })
        .getAttribute('aria-selected'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: 'Años académicos' }));
    expect(
      await screen.findByRole('heading', { name: 'Años académicos' }),
    ).toBeTruthy();
    expect(screen.getByText('En contexto')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Catálogo de asignaturas' }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Catálogo de asignaturas' }),
    ).toBeTruthy();
    expect(
      screen.getAllByText('Lenguaje y Comunicación').length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Matemática')).toBeTruthy();
  });

  it('moves between Cursos tabs with arrow keys and exposes the selected panel', async () => {
    render(<AcademicAdminScreen api={adminClient()} view="structure" />);
    const coursesTab = await screen.findByRole('tab', {
      name: 'Cursos de 2026',
    });
    coursesTab.focus();
    fireEvent.keyDown(coursesTab, { key: 'ArrowRight' });

    const yearsTab = screen.getByRole('tab', { name: 'Años académicos' });
    expect(yearsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(yearsTab);
    expect(yearsTab.getAttribute('aria-controls')).toBe('admin-courses-panel');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      yearsTab.id,
    );
  });

  it('shows the year in context with its panorama on every overview', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="overview" />);

    const context = await screen.findByRole('region', {
      name: 'Año en contexto',
    });
    expect(within(context).getByText('2026')).toBeTruthy();
    expect(within(context).getByText('Activo')).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Panorama de 2026' }),
    ).toBeTruthy();
    expect(await screen.findByText('242')).toBeTruthy();
    expect(screen.getByText('Sincronizados desde EduPay')).toBeTruthy();
    expect(client.getAcademicYearOverview).toHaveBeenCalledWith(id);
  });

  it('offers to create the next year with its label when it does not exist', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="overview" />);

    expect(
      await screen.findByRole('heading', { name: 'Preparar 2027' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: '1. Crear el año 2027' }),
    ).toBeTruthy();
    expect(
      (document.getElementById('academic-year-label') as HTMLInputElement)
        .value,
    ).toBe('2027');
  });

  it('copies the course list into the draft next year after a preview', async () => {
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [year, draft2027],
        nextCursor: null,
      })),
    });
    render(<AcademicAdminScreen api={client} view="overview" />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Revisar cursos a copiar desde 2026',
      }),
    );
    expect(await screen.findByText('1° Básico A')).toBeTruthy();
    expect(screen.getByText(/Ya existen y no se tocan: Kínder/)).toBeTruthy();
    expect(client.copyAcademicYearCourses).toHaveBeenCalledWith(id6, {
      sourceAcademicYearId: id,
      dryRun: true,
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Crear 2 cursos en borrador' }),
    );
    expect(
      await screen.findByText('Se crearon 2 cursos en borrador en 2027.'),
    ).toBeTruthy();
    expect(client.copyAcademicYearCourses).toHaveBeenLastCalledWith(id6, {
      sourceAcademicYearId: id,
      dryRun: false,
    });
  });

  it('shares the chosen year between views and explains a draft year', async () => {
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [year, draft2027],
        nextCursor: null,
      })),
    });
    const { unmount } = render(
      <AcademicAdminScreen api={client} view="structure" />,
    );
    const contextSelect = (await screen.findByLabelText(
      'Cambiar año',
    )) as HTMLSelectElement;
    fireEvent.change(contextSelect, { target: { value: id6 } });

    expect(
      await screen.findByRole('heading', { name: 'Cursos de 2027' }),
    ).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Cursos de 2027' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Aún no hay cursos en 2027' }),
    ).toBeTruthy();
    expect(
      await screen.findByText(
        /Estás preparando 2027; 2026 sigue siendo el año activo/,
      ),
    ).toBeTruthy();
    unmount();

    render(<AcademicAdminScreen api={client} view="overview" />);
    expect(
      await screen.findByRole('heading', { name: 'Panorama de 2027' }),
    ).toBeTruthy();
  });

  it('flags courses without subjects and opens the detail of the chosen course', async () => {
    const withoutSubjects = { ...course, id: id2, label: '8º Básico B' };
    const otherYearCourse = {
      ...course,
      id: id3,
      academicYearId: id6,
      label: '1° Básico 2027',
      status: 'DRAFT' as const,
    };
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [year, draft2027],
        nextCursor: null,
      })),
      listCourses: vi.fn(async () => ({
        items: [course, withoutSubjects, otherYearCourse],
        nextCursor: null,
      })),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    expect(
      await screen.findByText('2 cursos · 1 sin asignaturas'),
    ).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Cursos de 2026' });
    expect(within(list).queryByText('1° Básico 2027')).toBeNull();
    const flagged = within(list).getByRole('button', { name: /8º Básico B/ });
    expect(within(flagged).getByText('Sin asignaturas')).toBeTruthy();

    fireEvent.click(flagged);
    expect(flagged.getAttribute('aria-current')).toBe('true');
    expect(
      screen.getByRole('heading', { name: '8º Básico B', level: 3 }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('tab', { name: 'Asignaturas y profesores' }),
    );
    expect(await screen.findByText('Asignaturas de 8º Básico B')).toBeTruthy();
  });

  it('shows a neutral state when the selected year has no courses', async () => {
    const client = adminClient({
      listCourses: vi.fn(async () => ({ items: [], nextCursor: null })),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    expect(
      await screen.findByRole('heading', { name: 'Aún no hay cursos en 2026' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Nuevo curso/ })).toBeTruthy();
    expect(screen.queryByText('Sin asignaturas')).toBeNull();
  });

  it('creates a course in the year in context from a dialog', async () => {
    const client = adminClient({
      createCourse: vi.fn(async (input) => ({
        ...course,
        id: id2,
        label: input.label,
        status: input.status ?? ('DRAFT' as const),
      })),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    fireEvent.click(await screen.findByRole('button', { name: /Nuevo curso/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Nuevo curso en 2026',
    });
    expect(within(dialog).queryByLabelText('Año del nuevo curso')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Nombre del curso'), {
      target: { value: '8º Básico B' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Crear curso' }),
    );

    await waitFor(() =>
      expect(client.createCourse).toHaveBeenCalledWith({
        academicYearId: id,
        label: '8º Básico B',
        status: 'DRAFT',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('lets an administrator close a manual enrollment from the roster after confirming', async () => {
    const getCourseRoster = vi
      .fn()
      .mockResolvedValueOnce({
        items: [
          {
            enrollmentId: 'synthetic-edupay-enrollment',
            sourceManaged: true,
            student: studentEduPay,
          },
          {
            enrollmentId: 'synthetic-manual-enrollment',
            sourceManaged: false,
            student: studentManual,
          },
        ],
        nextCursor: null,
        totalCount: 2,
      })
      .mockResolvedValueOnce({
        items: [
          {
            enrollmentId: 'synthetic-edupay-enrollment',
            sourceManaged: true,
            student: studentEduPay,
          },
        ],
        nextCursor: null,
        totalCount: 1,
      });
    const client = adminClient({ getCourseRoster });
    render(<AcademicAdminScreen api={client} view="structure" />);

    const roster = await screen.findByRole('table', {
      name: 'Roster de 7º Básico A',
    });
    expect(within(roster).getByText('Se gestiona en EduPay')).toBeTruthy();
    expect(
      within(roster).queryByRole('button', {
        name: 'Dar de baja a Claudio Arrau',
      }),
    ).toBeNull();
    fireEvent.click(
      within(roster).getByRole('button', {
        name: 'Dar de baja a Violeta Parra',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Dar de baja matrícula',
    });
    expect(client.deactivateEnrollment).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Confirmar baja' }),
    );

    expect(
      await screen.findByText(
        'Violeta Parra quedó dado de baja de 7º Básico A.',
      ),
    ).toBeTruthy();
    expect(client.deactivateEnrollment).toHaveBeenCalledWith(
      'synthetic-manual-enrollment',
    );
    await waitFor(() => expect(getCourseRoster).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open with the reason when the API rejects the closure', async () => {
    const client = adminClient({
      getCourseRoster: vi.fn(async () => ({
        items: [
          {
            enrollmentId: 'synthetic-manual-enrollment',
            sourceManaged: false,
            student: studentManual,
          },
        ],
        nextCursor: null,
        totalCount: 1,
      })),
      deactivateEnrollment: vi.fn(async () => {
        throw new Error('El año académico es de solo lectura.');
      }),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Dar de baja a Violeta Parra',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Dar de baja matrícula',
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Confirmar baja' }),
    );
    expect(
      await within(dialog).findByText('No pudimos dar de baja la matrícula'),
    ).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('lists inconsistent enrollments with their reasons and closes only manual ones', async () => {
    const inconsistent = {
      items: [
        {
          enrollmentId: 'synthetic-orphan',
          sourceManaged: false,
          reasons: ['STUDENT_INACTIVE', 'COURSE_ARCHIVED'] as const,
          student: {
            id: id2,
            firstName: 'Prueba',
            lastName: 'Sintética',
            status: 'INACTIVE' as const,
          },
          course: {
            id,
            label: 'TEST-ONLY 1° Medio A',
            status: 'ARCHIVED' as const,
          },
          academicYear: { id, label: '2026', status: 'ACTIVE' as const },
        },
        {
          enrollmentId: 'synthetic-source-orphan',
          sourceManaged: true,
          reasons: ['COURSE_ARCHIVED'] as const,
          student: {
            id,
            firstName: 'Claudio',
            lastName: 'Arrau',
            status: 'ACTIVE' as const,
          },
          course: { id, label: '6º Básico B', status: 'ARCHIVED' as const },
          academicYear: { id, label: '2026', status: 'ACTIVE' as const },
        },
      ],
      nextCursor: null,
      totalCount: 2,
    };
    const listInconsistentEnrollments = vi
      .fn()
      .mockResolvedValueOnce({
        ...inconsistent,
        items: inconsistent.items.map((item) => ({
          ...item,
          reasons: [...item.reasons],
        })),
      })
      .mockResolvedValueOnce({ items: [], nextCursor: null, totalCount: 0 });
    const client = adminClient({ listInconsistentEnrollments });
    render(<AcademicAdminScreen api={client} view="enrollments" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Por revisar' }));

    const table = await screen.findByRole('table', {
      name: 'Matrículas por revisar',
    });
    expect(within(table).getByText('Alumno inactivo')).toBeTruthy();
    expect(within(table).getAllByText('Curso archivado')).toHaveLength(2);
    expect(within(table).getByText('Se gestiona en EduPay')).toBeTruthy();
    expect(screen.getByText('2 por revisar')).toBeTruthy();

    fireEvent.click(
      within(table).getByRole('button', {
        name: 'Dar de baja a Prueba Sintética de TEST-ONLY 1° Medio A',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Dar de baja matrícula',
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Confirmar baja' }),
    );

    expect(await screen.findByText('Sin matrículas por revisar')).toBeTruthy();
    expect(client.deactivateEnrollment).toHaveBeenCalledWith(
      'synthetic-orphan',
    );
    expect(client.deactivateEnrollment).toHaveBeenCalledTimes(1);
  });

  it('shows a recoverable error for the inconsistent enrollment review', async () => {
    const client = adminClient({
      listInconsistentEnrollments: vi
        .fn()
        .mockRejectedValueOnce(new Error('Servicio sintético no disponible.'))
        .mockResolvedValueOnce({ items: [], nextCursor: null, totalCount: 0 }),
    });
    render(<AcademicAdminScreen api={client} view="enrollments" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Por revisar' }));

    const alert = await screen.findByText(
      'No pudimos cargar las matrículas por revisar',
    );
    const section = alert.closest('section') as HTMLElement;
    fireEvent.click(
      within(section).getByRole('button', { name: 'Reintentar' }),
    );
    expect(await screen.findByText('Sin matrículas por revisar')).toBeTruthy();
  });

  it('shows a roster load error and lets the administrator retry', async () => {
    const client = adminClient({
      getCourseRoster: vi
        .fn()
        .mockRejectedValueOnce(new Error('Servicio sintético no disponible.'))
        .mockResolvedValueOnce({
          items: [
            {
              enrollmentId: 'synthetic-enrollment',
              sourceManaged: true,
              student: studentEduPay,
            },
          ],
          nextCursor: null,
          totalCount: 1,
        }),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    expect(await screen.findByText('No pudimos cargar el roster')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    const roster = await screen.findByRole('table', {
      name: 'Roster de 7º Básico A',
    });
    expect(within(roster).getByText('Claudio Arrau')).toBeTruthy();
    expect(client.getCourseRoster).toHaveBeenCalledTimes(2);
  });

  it('shows responsibility load errors instead of reporting an empty assignment', async () => {
    const client = adminClient({
      getAssignedTeachers: vi
        .fn()
        .mockRejectedValueOnce(new Error('Servicio sintético no disponible.'))
        .mockResolvedValueOnce([
          {
            id: 'synthetic-assignment',
            courseSubjectId: id,
            teacherId: teacher1.id,
            status: 'ACTIVE' as const,
            teacher: teacher1,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        ]),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);
    fireEvent.click(
      await screen.findByRole('tab', { name: 'Asignaturas y profesores' }),
    );

    expect(
      await screen.findByText('No pudimos cargar las responsabilidades'),
    ).toBeTruthy();
    expect(
      screen.queryByText('Sin profesores asignados actualmente.'),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Gabriela Mistral')).toBeTruthy();
    expect(client.getAssignedTeachers).toHaveBeenCalledTimes(2);
  });

  it('loads every relevant academic page before calculating subject progress', async () => {
    const pagedYear = {
      ...year,
      id: id3,
      label: '2027',
      status: 'DRAFT' as const,
    };
    const pagedCourse = {
      ...course,
      id: id4,
      academicYearId: id,
      label: '8º Básico B',
    };
    const pagedSubject = { ...subject2, id: id5, name: 'Ciencias' };
    const pagedCourseSubject = {
      ...courseSubject1,
      id: id6,
      courseId: pagedCourse.id,
      subjectId: pagedSubject.id,
      course: pagedCourse,
      subject: pagedSubject,
    };
    const client = adminClient({
      listAcademicYears: vi.fn(async (cursor?: string) =>
        cursor === 'years-page-2'
          ? { items: [pagedYear], nextCursor: null }
          : { items: [year], nextCursor: 'years-page-2' },
      ),
      listCourses: vi.fn(async (_academicYearId?: string, cursor?: string) =>
        cursor === 'courses-page-2'
          ? { items: [pagedCourse], nextCursor: null }
          : { items: [course], nextCursor: 'courses-page-2' },
      ),
      listSubjects: vi.fn(async (cursor?: string) =>
        cursor === 'subjects-page-2'
          ? { items: [pagedSubject], nextCursor: null }
          : { items: [subject1], nextCursor: 'subjects-page-2' },
      ),
      listCourseSubjects: vi.fn(async (_courseId?: string, cursor?: string) =>
        cursor === 'course-subjects-page-2'
          ? { items: [pagedCourseSubject], nextCursor: null }
          : { items: [courseSubject1], nextCursor: 'course-subjects-page-2' },
      ),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    // Both courses count their subjects only after every page loaded.
    expect(await screen.findByText('2 cursos')).toBeTruthy();
    expect(
      screen.getAllByRole('option', { name: '2027 · Borrador' }).length,
    ).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Cursos de 2026' })).getByRole(
        'button',
        { name: /8º Básico B/ },
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Sin asignaturas')).toBeNull();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Catálogo de asignaturas' }),
    );
    expect(screen.getByText('Ciencias')).toBeTruthy();

    expect(client.listAcademicYears).toHaveBeenCalledTimes(2);
    expect(client.listAcademicYears).toHaveBeenNthCalledWith(2, 'years-page-2');
    expect(client.listCourses).toHaveBeenCalledTimes(2);
    expect(client.listCourses).toHaveBeenNthCalledWith(
      2,
      undefined,
      'courses-page-2',
    );
    expect(client.listSubjects).toHaveBeenCalledTimes(2);
    expect(client.listSubjects).toHaveBeenNthCalledWith(2, 'subjects-page-2');
    expect(client.listCourseSubjects).toHaveBeenCalledTimes(2);
    expect(client.listCourseSubjects).toHaveBeenNthCalledWith(
      2,
      undefined,
      'course-subjects-page-2',
    );
  });

  it('does not show subject progress success when a later page fails', async () => {
    const client = adminClient({
      listCourses: vi.fn(async (_academicYearId?: string, cursor?: string) => {
        if (cursor === 'courses-page-failure') {
          throw new Error('courses page failed');
        }
        return { items: [course], nextCursor: 'courses-page-failure' };
      }),
    });
    render(<AcademicAdminScreen api={client} view="overview" />);

    expect(
      await screen.findByText('No pudimos completar la acción'),
    ).toBeTruthy();
    expect(screen.queryByText(/Sin pendientes/)).toBeNull();
    expect(screen.queryByText(/sin asignaturas/)).toBeNull();
  });

  it('stops on a repeated cursor instead of requesting pages forever', async () => {
    const client = adminClient({
      listSubjects: vi.fn(async () => ({
        items: [subject1],
        nextCursor: 'repeated-subjects-page',
      })),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);

    expect(
      await screen.findByText('No pudimos completar la acción'),
    ).toBeTruthy();
    expect(client.listSubjects).toHaveBeenCalledTimes(2);
  });

  it('discards late data from the previous tenant during a context reload', async () => {
    const tenantAYear = { ...year, id: id3, label: 'Tenant A 2026' };
    const tenantACourse = {
      ...course,
      id: id4,
      academicYearId: tenantAYear.id,
      label: 'Curso Tenant A',
    };
    const tenantASubject = {
      ...subject1,
      id: id5,
      name: 'Asignatura Tenant A',
    };
    const tenantACourseSubject = {
      ...courseSubject1,
      id: id6,
      courseId: tenantACourse.id,
      subjectId: tenantASubject.id,
      course: tenantACourse,
      subject: tenantASubject,
    };
    const tenantBYear = { ...year, label: 'Tenant B 2026' };
    const tenantBCourse = { ...course, label: 'Curso Tenant B' };
    const tenantBSubject = { ...subject2, name: 'Asignatura Tenant B' };
    const tenantBCourseSubject = {
      ...courseSubject1,
      course: tenantBCourse,
      subject: tenantBSubject,
    };
    const firstYears = deferred<AcademicYearsPage>();
    const secondYears = deferred<AcademicYearsPage>();
    const firstCourses = deferred<CoursesPage>();
    const secondCourses = deferred<CoursesPage>();
    const firstStudents = deferred<StudentsPage>();
    const secondStudents = deferred<StudentsPage>();
    const firstTeachers = deferred<TeachersPage>();
    const secondTeachers = deferred<TeachersPage>();
    const firstSubjects = deferred<SubjectsPage>();
    const secondSubjects = deferred<SubjectsPage>();
    const firstCourseSubjects = deferred<CourseSubjectsPage>();
    const secondCourseSubjects = deferred<CourseSubjectsPage>();
    const firstPreparation = deferred<AcademicPreparation>();
    const secondPreparation = deferred<AcademicPreparation>();
    let tenant = 'tenant-a';
    const client = adminClient({
      listAcademicYears: vi.fn(() =>
        tenant === 'tenant-a' ? firstYears.promise : secondYears.promise,
      ),
      listCourses: vi.fn(() =>
        tenant === 'tenant-a' ? firstCourses.promise : secondCourses.promise,
      ),
      listStudents: vi.fn(() =>
        tenant === 'tenant-a' ? firstStudents.promise : secondStudents.promise,
      ),
      listTeachers: vi.fn(() =>
        tenant === 'tenant-a' ? firstTeachers.promise : secondTeachers.promise,
      ),
      listSubjects: vi.fn(() =>
        tenant === 'tenant-a' ? firstSubjects.promise : secondSubjects.promise,
      ),
      listCourseSubjects: vi.fn(() =>
        tenant === 'tenant-a'
          ? firstCourseSubjects.promise
          : secondCourseSubjects.promise,
      ),
      getAcademicPreparationStatus: vi.fn(() =>
        tenant === 'tenant-a'
          ? firstPreparation.promise
          : secondPreparation.promise,
      ),
    });
    const sessionA = sessionForTenant('tenant-a');
    const sessionB = sessionForTenant('tenant-b');
    const renderFor = (session: TrustedCurrentSession) => (
      <IdentitySessionContext.Provider value={sessionContext(session)}>
        <AcademicAdminScreen api={client} view="structure" />
      </IdentitySessionContext.Provider>
    );
    const view = render(renderFor(sessionA));

    await waitFor(() =>
      expect(client.listAcademicYears).toHaveBeenCalledTimes(1),
    );
    tenant = 'tenant-b';
    view.rerender(renderFor(sessionB));
    await waitFor(() =>
      expect(client.listAcademicYears).toHaveBeenCalledTimes(2),
    );

    secondYears.resolve({ items: [tenantBYear], nextCursor: null });
    secondCourses.resolve({ items: [tenantBCourse], nextCursor: null });
    secondStudents.resolve({ items: [], nextCursor: null });
    secondTeachers.resolve({ items: [], nextCursor: null });
    secondSubjects.resolve({ items: [tenantBSubject], nextCursor: null });
    secondCourseSubjects.resolve({
      items: [tenantBCourseSubject],
      nextCursor: null,
    });
    secondPreparation.resolve({
      ...academicPreparation,
      academicYears: {
        ...academicPreparation.academicYears,
        selectedActiveYearId: tenantBYear.id,
      },
    });

    expect(
      (await screen.findAllByRole('option', { name: /^Tenant B 2026/ })).length,
    ).toBeGreaterThan(0);

    firstYears.resolve({ items: [tenantAYear], nextCursor: null });
    firstCourses.resolve({ items: [tenantACourse], nextCursor: null });
    firstStudents.resolve({ items: [], nextCursor: null });
    firstTeachers.resolve({ items: [], nextCursor: null });
    firstSubjects.resolve({ items: [tenantASubject], nextCursor: null });
    firstCourseSubjects.resolve({
      items: [tenantACourseSubject],
      nextCursor: null,
    });
    firstPreparation.resolve(academicPreparation);

    await waitFor(() => {
      expect(
        screen.getAllByRole('option', { name: /^Tenant B 2026/ }).length,
      ).toBeGreaterThan(0);
      expect(screen.queryByText('Tenant A 2026')).toBeNull();
    });
  });

  it('shows a bounded read-only state for associations in a closed year', async () => {
    const closedYear = { ...year, status: 'CLOSED' as const };
    const closedCourse = { ...course, status: 'ACTIVE' as const };
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [closedYear],
        nextCursor: null,
      })),
      listCourses: vi.fn(async () => ({
        items: [closedCourse],
        nextCursor: null,
      })),
    });
    render(<AcademicAdminScreen api={client} view="structure" />);
    expect(
      await screen.findByRole('heading', { name: 'Cursos de 2026' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Nuevo curso/ })).toBeNull();
    fireEvent.click(
      screen.getByRole('tab', { name: 'Asignaturas y profesores' }),
    );

    expect(
      await screen.findByText('Configuración en solo lectura'),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Agregar asignatura al curso' }),
    ).toHaveProperty('disabled', true);
    expect(
      screen.getByText(/las asignaciones existentes se conservan/i),
    ).toBeTruthy();
  });

  it('keeps draft courses in closed years read-only and unavailable for new work', async () => {
    const closedYear = {
      ...year,
      id: id3,
      label: '2025',
      status: 'CLOSED' as const,
    };
    const closedDraftCourse = {
      ...course,
      id: id4,
      academicYearId: closedYear.id,
      label: '6º Básico B',
      status: 'DRAFT' as const,
    };
    render(
      <AcademicAdminScreen
        api={adminClient({
          listAcademicYears: vi.fn(async () => ({
            items: [year, closedYear],
            nextCursor: null,
          })),
          listCourses: vi.fn(async () => ({
            items: [course, closedDraftCourse],
            nextCursor: null,
          })),
        })}
        view="structure"
      />,
    );

    fireEvent.change(await screen.findByLabelText('Cambiar año'), {
      target: { value: id3 },
    });
    expect(
      await screen.findByRole('heading', { name: '6º Básico B', level: 3 }),
    ).toBeTruthy();
    expect(screen.getByText('Solo lectura')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Nuevo curso/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Activar curso' })).toBeNull();
    expect(
      screen.queryByRole('link', { name: /Incorporar alumno nuevo/ }),
    ).toBeNull();
  });

  it('creates and archives a subject from the Subject Catalog tab', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="structure" />);
    fireEvent.click(
      await screen.findByRole('tab', { name: 'Catálogo de asignaturas' }),
    );

    const input = screen.getByLabelText(/nombre de la asignatura/i);
    fireEvent.change(input, { target: { value: 'Historia y Geografía' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear asignatura' }));

    await waitFor(() => {
      expect(client.createSubject).toHaveBeenCalledWith({
        name: 'Historia y Geografía',
      });
    });

    const archiveButtons = screen.getAllByRole('button', { name: 'Archivar' });
    fireEvent.click(archiveButtons[0]!);

    await waitFor(() => {
      expect(client.updateSubject).toHaveBeenCalledWith(id, {
        status: 'ARCHIVED',
      });
    });
  });

  it('manages course subjects and teacher assignments in structure view', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="structure" />);
    fireEvent.click(
      await screen.findByRole('tab', { name: 'Asignaturas y profesores' }),
    );

    expect(await screen.findByText('General del curso')).toBeTruthy();
    expect(await screen.findByText('Gabriela Mistral')).toBeTruthy();

    // Unassign teacher
    const removeBtn = screen.getByRole('button', {
      name: /desasignar a gabriela/i,
    });
    fireEvent.click(removeBtn);
    await waitFor(() => {
      expect(client.deactivateTeacherAssignment).toHaveBeenCalledWith(
        'assign-1',
      );
    });
  });

  it('renders students with their source, course of the year and search', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="people" />);
    expect(
      await screen.findByRole('heading', { name: 'Alumnos' }),
    ).toBeTruthy();
    expect(screen.getByText('Claudio Arrau')).toBeTruthy();
    expect(screen.getByText('Sincronizado desde EduPay')).toBeTruthy();
    expect(screen.getByText('Violeta Parra')).toBeTruthy();
    expect(screen.getByText(/Registro manual/)).toBeTruthy();

    // The course column shows the enrollment of the year in context.
    expect(
      screen.getByRole('columnheader', { name: 'Curso 2026' }),
    ).toBeTruthy();
    expect(await screen.findByText('7º Básico A')).toBeTruthy();
    expect(screen.getByText('Sin matrícula')).toBeTruthy();
    expect(client.listStudents).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
      id,
    );

    const searchInput = screen.getByLabelText(/buscar alumno/i);
    fireEvent.change(searchInput, { target: { value: 'Claudio' } });

    await waitFor(() => {
      expect(client.listStudents).toHaveBeenCalledWith(
        'Claudio',
        undefined,
        undefined,
        id,
      );
    });
  });

  it('admits new students from Matrículas in the year in context', async () => {
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [year, draft2027],
        nextCursor: null,
      })),
    });
    const { unmount } = render(
      <AcademicAdminScreen api={client} view="people" />,
    );
    expect(
      (
        await screen.findByRole('link', { name: 'Incorporar alumno' })
      ).getAttribute('href'),
    ).toBe('/administracion/matriculas');
    unmount();

    render(<AcademicAdminScreen api={client} view="enrollments" />);
    expect(
      (
        await screen.findByRole('tab', { name: 'Incorporar alumno nuevo' })
      ).getAttribute('aria-selected'),
    ).toBe('true');
    // ADR-0024: the student form admits with RUN/IPE and a course.
    const run = (await screen.findByLabelText('RUN')) as HTMLInputElement;
    const firstName = screen.getByLabelText('Nombres') as HTMLInputElement;
    const lastName = screen.getByLabelText('Apellidos') as HTMLInputElement;
    const email = screen.getByLabelText(
      'Correo electrónico (opcional)',
    ) as HTMLInputElement;
    expect(run.required).toBe(true);
    expect(firstName.required).toBe(true);
    expect(lastName.required).toBe(true);
    expect(email.required).toBe(false);
    expect((screen.getByLabelText('Curso') as HTMLSelectElement).required).toBe(
      true,
    );
    // The year in context (2026) wins over the draft year by default.
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Año académico') as HTMLSelectElement).value,
      ).toBe(id),
    );
    expect(
      screen.getByText(/La matrícula no crea la cuenta de acceso/),
    ).toBeTruthy();
    expect(client.createStudent).not.toHaveBeenCalled();
  });

  it('ignores an older student search response when a newer query finishes first', async () => {
    const oldSearch = deferred<StudentsPage>();
    const newSearch = deferred<StudentsPage>();
    const staleStudent = {
      ...studentEduPay,
      id: id3,
      firstName: 'Resultado',
      lastName: 'Obsoleto',
    };
    const currentStudent = {
      ...studentManual,
      id: id4,
      firstName: 'Resultado',
      lastName: 'Vigente',
    };
    const client = adminClient({
      listStudents: vi.fn(async (query?: string) => {
        if (query === 'obsoleto') return oldSearch.promise;
        if (query === 'vigente') return newSearch.promise;
        return { items: [studentEduPay, studentManual], nextCursor: null };
      }),
    });
    render(<AcademicAdminScreen api={client} view="people" />);
    const search = await screen.findByLabelText(/buscar alumno/i);

    fireEvent.change(search, { target: { value: 'obsoleto' } });
    fireEvent.change(search, { target: { value: 'vigente' } });
    newSearch.resolve({
      items: [currentStudent],
      nextCursor: null,
      totalCount: 1,
    });
    expect(await screen.findByText('Resultado Vigente')).toBeTruthy();
    oldSearch.resolve({
      items: [staleStudent],
      nextCursor: null,
      totalCount: 1,
    });

    await waitFor(() => {
      expect(screen.getByText('Resultado Vigente')).toBeTruthy();
      expect(screen.queryByText('Resultado Obsoleto')).toBeNull();
    });
  });

  it('shows search errors without replacing the current student list', async () => {
    const client = adminClient({
      listStudents: vi.fn(async (query?: string) => {
        if (query) {
          throw new AcademicApiError({
            code: 'REQUEST_FAILED',
            details: [],
            message: 'La consulta no está disponible.',
            requestId: 'req-student-search',
            status: 503,
          });
        }
        return { items: [studentEduPay], nextCursor: null };
      }),
    });
    render(<AcademicAdminScreen api={client} view="people" />);
    const search = await screen.findByLabelText(/buscar alumno/i);
    fireEvent.change(search, { target: { value: 'claudio' } });

    expect(
      await screen.findByText(/La consulta no está disponible\./),
    ).toBeTruthy();
    expect(screen.getByText('Claudio Arrau')).toBeTruthy();
  });

  it('prevents modifying name fields on EduPay-sourced student records', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="people" />);
    const editButtons = await screen.findAllByRole('button', {
      name: 'Editar',
    });
    // First student is Claudio Arrau (source = EDUPAY)
    fireEvent.click(editButtons[0]!);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(
      await within(dialog).findByText(
        /los nombres de esta ficha se gestionan en bl-002/i,
      ),
    ).toBeTruthy();

    const firstNameInput = screen.getByDisplayValue(
      'Claudio',
    ) as HTMLInputElement;
    expect(firstNameInput.disabled).toBe(true);

    const emailInput = screen.getByLabelText(
      'Correo electrónico',
    ) as HTMLInputElement;
    expect(emailInput.disabled).toBe(false);
    fireEvent.change(emailInput, {
      target: { value: 'claudio.arrau@piano.cl' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(client.updateStudent).toHaveBeenCalledWith(id, {
        email: 'claudio.arrau@piano.cl',
      });
    });
  });

  it('locks email editing for already linked accounts to prevent divergence from Identity', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="people" />);
    const editButtons = await screen.findAllByRole('button', {
      name: 'Editar',
    });
    // Second student is Violeta Parra (identityUserId = 'usr-identity-123')
    fireEvent.click(editButtons[1]!);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(
      await within(dialog).findByText(
        /el correo de la cuenta vinculada se gestiona en identity/i,
      ),
    ).toBeTruthy();

    const emailInput = within(dialog).getByDisplayValue(
      'violeta@musica.cl',
    ) as HTMLInputElement;
    expect(emailInput.disabled).toBe(true);
  });

  it('renders teacher management and allows searching and editing', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="people" />);
    fireEvent.click(await screen.findByRole('tab', { name: /profesores/i }));

    expect(
      await screen.findByRole('heading', { name: 'Profesores' }),
    ).toBeTruthy();
    expect(screen.getByText('Gabriela Mistral')).toBeTruthy();

    // Search teachers
    const searchInput = screen.getByLabelText(/buscar profesor/i);
    fireEvent.change(searchInput, { target: { value: 'Gabriela' } });
    await waitFor(() => {
      expect(client.listTeachers).toHaveBeenCalledWith('Gabriela');
    });
  });

  it('enrolls an existing student only in courses of the year in context', async () => {
    const course2027 = {
      ...course,
      id: id3,
      academicYearId: id6,
      label: '8º Básico 2027',
      status: 'DRAFT' as const,
    };
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [year, draft2027],
        nextCursor: null,
      })),
      listCourses: vi.fn(async () => ({
        items: [course, course2027],
        nextCursor: null,
      })),
    });
    render(<AcademicAdminScreen api={client} view="enrollments" />);
    fireEvent.click(
      await screen.findByRole('tab', { name: 'Matricular alumno existente' }),
    );
    expect(window.location.search).toBe('?seccion=matricular');

    const courseSelect = (await screen.findByLabelText(
      'Curso',
    )) as HTMLSelectElement;
    expect(
      within(courseSelect).getByRole('option', { name: '7º Básico A' }),
    ).toBeTruthy();
    expect(
      within(courseSelect).queryByRole('option', { name: /2027/ }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Guardar asignación' }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: 'Matricular en el curso' }),
    );
    expect(
      await screen.findByText(
        'Claudio Arrau quedó matriculado en 7º Básico A.',
      ),
    ).toBeTruthy();
    expect(client.enrollStudent).toHaveBeenCalledWith({
      studentId: id,
      courseId: id,
    });

    fireEvent.click(
      screen.getByText('Excepción: habilitar solo una asignatura'),
    );
    fireEvent.change(screen.getByLabelText('Asignatura del curso'), {
      target: { value: id },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Habilitar asignatura' }),
    );
    await waitFor(() =>
      expect(client.directlyEnrollStudent).toHaveBeenCalledWith({
        studentId: id,
        courseSubjectId: id,
      }),
    );
  });

  it('saves and resumes the no-continuation decision without preparing enrollments', async () => {
    window.history.replaceState(
      null,
      '',
      '/administracion/matriculas?seccion=avance',
    );
    let draft: Awaited<
      ReturnType<AcademicApiClient['getCourseRolloverDraft']>
    >['draft'] = null;
    const save = vi.fn(async (input: SaveCourseRolloverDraft) => {
      draft = {
        plan: input.plan,
        revision: 1,
        preparedRevision: null,
        updatedAt: timestamp,
      };
      return { draft };
    });
    const prepare = vi.fn();
    const client = adminClient({
      listAcademicYears: vi.fn(async () => ({
        items: [year, draft2027],
        nextCursor: null,
      })),
      listCourses: vi.fn(async () => ({
        items: [
          course,
          {
            ...course,
            id: id5,
            label: '4° Medio A',
            academicYearId: id6,
            status: 'DRAFT' as const,
          },
        ],
        nextCursor: null,
      })),
      getCourseRolloverDraft: vi.fn(async () => ({ draft })),
      getCourseRoster: vi.fn(async () => ({
        items: [
          { enrollmentId: id3, sourceManaged: false, student: studentManual },
        ],
        nextCursor: null,
        totalCount: 1,
      })),
      getCourseRosterSummary: vi.fn(async () => ({
        sourceCourseId: id,
        fingerprint: 'a'.repeat(64),
        totalCount: 1,
        sourceManagedCount: 0,
        operationAllowed: true,
        maxRosterCount: 10_000,
      })),
      saveCourseRolloverDraft: save,
      promoteCourseEnrollments: prepare,
    });
    const view = render(
      <AcademicAdminScreen api={client} view="enrollments" />,
    );
    const destination = await screen.findByLabelText(
      'Curso de destino predeterminado',
    );
    await waitFor(() =>
      expect((destination as HTMLSelectElement).disabled).toBe(false),
    );
    fireEvent.change(destination, { target: { value: id5 } });
    fireEvent.change(await screen.findByLabelText(/Decisión para/), {
      target: { value: 'NO_CONTINUE' },
    });
    fireEvent.change(screen.getByLabelText('Curso de origen'), {
      target: { value: '' },
    });
    const confirmation = await screen.findByRole('dialog', {
      name: 'Tienes decisiones sin guardar',
    });
    fireEvent.click(
      within(confirmation).getByRole('button', { name: 'Volver a revisar' }),
    );
    expect(
      (screen.getByLabelText(/Decisión para/) as HTMLSelectElement).value,
    ).toBe('NO_CONTINUE');
    fireEvent.change(screen.getByLabelText('Buscar en esta página'), {
      target: { value: 'inexistente' },
    });
    expect(
      await screen.findByText('No hay alumnos que coincidan en esta página.'),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Buscar en esta página'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
    await screen.findByText(
      'Borrador guardado. Puedes retomar la revisión más tarde.',
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 0,
        plan: expect.objectContaining({
          defaultTargetCourseId: id5,
          overrides: [
            {
              sourceEnrollmentId: id3,
              targetCourseId: null,
              decision: 'NO_CONTINUE',
            },
          ],
        }),
      }),
    );
    expect(prepare).not.toHaveBeenCalled();
    view.unmount();
    render(<AcademicAdminScreen api={client} view="enrollments" />);
    await screen.findByText(
      'Borrador guardado. Puedes retomar la revisión más tarde.',
    );
    expect(
      (screen.getByLabelText(/Decisión para/) as HTMLSelectElement).value,
    ).toBe('NO_CONTINUE');
  });

  it('opens the Matrículas section named in the address', async () => {
    window.history.replaceState(
      null,
      '',
      '/administracion/matriculas?seccion=avance',
    );
    render(<AcademicAdminScreen api={adminClient()} view="enrollments" />);

    const promotionTab = await screen.findByRole('tab', {
      name: 'Avance anual',
    });
    await waitFor(() =>
      expect(promotionTab.getAttribute('aria-selected')).toBe('true'),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Preparar el padrón del próximo año',
      }),
    ).toBeTruthy();
  });

  it('renders a forbidden state without pretending data is available', async () => {
    const forbidden = new AcademicApiError({
      code: 'FORBIDDEN',
      details: [],
      message: 'forbidden',
      requestId: 'req-403',
      status: 403,
    });
    render(
      <AcademicAdminScreen
        api={adminClient({
          listAcademicYears: vi.fn(async () => {
            throw forbidden;
          }),
        })}
        view="overview"
      />,
    );
    expect(
      await screen.findByText('Sin permiso para este espacio'),
    ).toBeTruthy();
    expect(screen.getByText(/tu sesión está autenticada/i)).toBeTruthy();
  });

  it('labels students transferred from the EduPay sync (ADR-0026)', async () => {
    const client = adminClient({
      listStudents: vi.fn(async () => ({
        items: [{ ...studentEduPay, source: 'MANUAL' }, studentManual],
        nextCursor: null,
        totalCount: 2,
      })),
    });
    render(<AcademicAdminScreen api={client} view="people" />);
    expect(await screen.findByText('Traspasado desde EduPay')).toBeTruthy();
    expect(screen.getByText(/Registro manual/)).toBeTruthy();
    expect(screen.queryByText('Sincronizado desde EduPay')).toBeNull();
  });

  it('renders the total student count in the people tab and pagination bar', async () => {
    const client = adminClient({
      listStudents: vi.fn(async () => ({
        items: [studentEduPay, studentManual],
        nextCursor: 'opaque-next',
        totalCount: 229,
      })),
    });
    render(<AcademicAdminScreen api={client} view="people" />);
    expect(
      await screen.findByRole('tab', { name: 'Alumnos (229)' }),
    ).toBeTruthy();
    expect(await screen.findByText(/229 alumnos.*Página 1 de 5/)).toBeTruthy();
  });

  it('opens a student ficha by name and shows the identifier only inside it', async () => {
    const getStudentDetails = vi.fn(async () => ({
      ...studentManual,
      nationalIdType: 'RUN' as const,
      nationalId: '111111111',
    }));
    render(
      <AcademicAdminScreen
        api={adminClient({ getStudentDetails })}
        view="people"
      />,
    );

    const name = await screen.findByRole('button', { name: 'Violeta Parra' });
    expect(screen.queryByText('11.111.111-1')).toBeNull();
    expect(getStudentDetails).not.toHaveBeenCalled();
    fireEvent.click(name);
    const dialog = await screen.findByRole('dialog', {
      name: 'Ficha del alumno',
    });
    expect(await within(dialog).findByText('11.111.111-1')).toBeTruthy();
    expect(getStudentDetails).toHaveBeenCalledWith(studentManual.id);
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Editar datos' }),
    );
    expect(within(dialog).getByLabelText('Nombres')).toHaveProperty(
      'value',
      'Violeta',
    );
    expect(within(dialog).getByLabelText('Correo electrónico')).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('registers a provisional student IPE from the ficha and offers the BL-002 inbox', async () => {
    const provisional = {
      ...studentManual,
      identityUserId: null,
      identificationPending: true,
    };
    const completeStudentIdentification = vi.fn(async () => ({
      ...studentManual,
      identityUserId: null,
    }));
    const client = adminClient({
      listStudents: vi.fn(async () => ({
        items: [provisional],
        nextCursor: null,
      })),
      getStudentDetails: vi.fn(async () => ({
        ...provisional,
        nationalIdType: null,
        nationalId: null,
      })),
      completeStudentIdentification,
    });
    render(<AcademicAdminScreen api={client} view="people" />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Violeta Parra' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Ficha del alumno',
    });
    fireEvent.click(
      await within(dialog).findByRole('button', {
        name: 'Registrar RUN o IPE',
      }),
    );
    fireEvent.change(within(dialog).getByLabelText('Tipo de identificación'), {
      target: { value: 'IPE' },
    });
    fireEvent.change(within(dialog).getByLabelText('IPE'), {
      target: { value: 'IPE123456' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Guardar identificación' }),
    );
    expect(await within(dialog).findByText('IPE123456')).toBeTruthy();
    expect(completeStudentIdentification).toHaveBeenCalledWith(
      studentManual.id,
      {
        nationalIdType: 'IPE',
        nationalId: 'IPE123456',
      },
    );
    expect(
      within(dialog).getByRole('link', {
        name: 'Nuevos desde Académico en BL-002',
      }),
    ).toHaveProperty(
      'href',
      'https://edupay.baselogic.cl/alumnos/por-incorporar',
    );
  });

  it('does not present a page size as the student total when the API omits it', async () => {
    const client = adminClient({
      listStudents: vi.fn(async () => ({
        items: [studentEduPay, studentManual],
        nextCursor: 'opaque-next',
      })),
    });
    render(<AcademicAdminScreen api={client} view="people" />);

    expect(
      await screen.findByRole('tab', { name: 'Alumnos (2+)' }),
    ).toBeTruthy();
    const summary = screen.getByText(/^Página 1$/);
    expect(summary.textContent).not.toMatch(/de 1/);
    expect(screen.queryByText(/2 alumnos/)).toBeNull();
  });

  it('pages students with server cursors and keeps the page after saving', async () => {
    const secondPageStudent = {
      ...studentManual,
      id: id3,
      identityUserId: null,
      firstName: 'Matilde',
      lastName: 'Ladrón',
      email: null,
    };
    const listStudents = vi.fn(
      async (_search?: string, cursor?: string): Promise<StudentsPage> =>
        cursor === 'cursor-page-2'
          ? { items: [secondPageStudent], nextCursor: null, totalCount: 51 }
          : {
              items: [studentEduPay, studentManual],
              nextCursor: 'cursor-page-2',
              totalCount: 51,
            },
    );
    const client = adminClient({
      listStudents,
      getStudentDetails: vi.fn(async () => ({
        ...secondPageStudent,
        nationalIdType: null,
        nationalId: null,
      })),
      updateStudent: vi.fn(async (_id, input) => ({
        ...secondPageStudent,
        email: input.email ?? null,
      })),
    });
    render(<AcademicAdminScreen api={client} view="people" />);

    expect(await screen.findByText('51 alumnos · Página 1 de 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText('Matilde Ladrón')).toBeTruthy();
    expect(screen.getByText('51 alumnos · Página 2 de 2')).toBeTruthy();
    expect(listStudents).toHaveBeenLastCalledWith(
      undefined,
      'cursor-page-2',
      undefined,
      id,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.change(await screen.findByLabelText('Correo electrónico'), {
      target: { value: 'matilde@example.test' },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Guardar cambios' }),
    );
    await waitFor(() => {
      expect(client.updateStudent).toHaveBeenCalledWith(id3, {
        email: 'matilde@example.test',
      });
    });
    await waitFor(() => {
      expect(
        listStudents.mock.calls.filter(
          ([, cursor]) => cursor === 'cursor-page-2',
        ),
      ).toHaveLength(2);
    });
    expect(screen.getByRole('button', { name: 'Matilde Ladrón' })).toBeTruthy();
    expect(screen.getByText('51 alumnos · Página 2 de 2')).toBeTruthy();
    expect(
      screen.queryByLabelText('Cargando información académica'),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(await screen.findByText('Claudio Arrau')).toBeTruthy();
    expect(screen.getByText('51 alumnos · Página 1 de 2')).toBeTruthy();
  });

  it('waits for typing to settle before searching students', async () => {
    const client = adminClient();
    render(<AcademicAdminScreen api={client} view="people" />);
    const search = await screen.findByLabelText(/buscar alumno/i);

    fireEvent.change(search, { target: { value: 'Cl' } });
    fireEvent.change(search, { target: { value: 'Cla' } });
    fireEvent.change(search, { target: { value: 'Claudio' } });

    await waitFor(() => {
      expect(client.listStudents).toHaveBeenCalledWith(
        'Claudio',
        undefined,
        undefined,
        id,
      );
    });
    expect(client.listStudents).not.toHaveBeenCalledWith(
      'Cl',
      undefined,
      undefined,
      id,
    );
    expect(client.listStudents).not.toHaveBeenCalledWith(
      'Cla',
      undefined,
      undefined,
      id,
    );
  });

  it('filters students by status on the server and restarts at the first page', async () => {
    const inactive = {
      ...studentManual,
      id: id5,
      identityUserId: null,
      firstName: 'Inés',
      lastName: 'Retirada',
      status: 'INACTIVE' as const,
    };
    const listStudents = vi.fn(
      async (
        _search?: string,
        cursor?: string,
        status?: 'ACTIVE' | 'INACTIVE',
      ): Promise<StudentsPage> => {
        if (status === 'INACTIVE')
          return { items: [inactive], nextCursor: null, totalCount: 1 };
        return cursor
          ? { items: [studentManual], nextCursor: null, totalCount: 51 }
          : {
              items: [studentEduPay],
              nextCursor: 'cursor-page-2',
              totalCount: 51,
            };
      },
    );
    render(
      <AcademicAdminScreen api={adminClient({ listStudents })} view="people" />,
    );
    await screen.findByText('51 alumnos · Página 1 de 2');
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await screen.findByText('51 alumnos · Página 2 de 2');

    fireEvent.change(screen.getByLabelText('Estado'), {
      target: { value: 'INACTIVE' },
    });
    expect(await screen.findByText('Inés Retirada')).toBeTruthy();
    expect(screen.getByText('1 resultados · Página 1 de 1')).toBeTruthy();
    expect(listStudents).toHaveBeenLastCalledWith(
      undefined,
      undefined,
      'INACTIVE',
      id,
    );
  });

  it('shows a recoverable error when a student page cannot load', async () => {
    let failNextPage = true;
    const listStudents = vi.fn(
      async (_search?: string, cursor?: string): Promise<StudentsPage> => {
        if (cursor && failNextPage) {
          failNextPage = false;
          throw new AcademicApiError({
            code: 'REQUEST_FAILED',
            details: [],
            message: 'El servicio no respondió.',
            requestId: 'req-student-page',
            status: 503,
          });
        }
        return cursor
          ? { items: [studentManual], nextCursor: null, totalCount: 51 }
          : {
              items: [studentEduPay],
              nextCursor: 'cursor-page-2',
              totalCount: 51,
            };
      },
    );
    render(
      <AcademicAdminScreen api={adminClient({ listStudents })} view="people" />,
    );
    await screen.findByText('51 alumnos · Página 1 de 2');
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));

    expect(await screen.findByText(/El servicio no respondió\./)).toBeTruthy();
    expect(screen.getByText('Última consulta completada')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Violeta Parra')).toBeTruthy();
    expect(screen.getByText('51 alumnos · Página 2 de 2')).toBeTruthy();
    expect(screen.queryByText(/El servicio no respondió\./)).toBeNull();
  });
});
