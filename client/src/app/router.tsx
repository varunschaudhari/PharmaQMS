import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Skeleton } from '../components/ui/skeleton';
import { LoginPage } from '../features/auth/pages/login-page';
import { QaHomePage } from '../features/dashboard/pages/qa-home-page';
import { ScanLandingPage } from '../mobile/pages/scan-landing-page';
import { DesktopShell } from './desktop-shell';
import { PlatformAdminRoute } from './platform-admin-route';
import { ProtectedRoute } from './protected-route';

// `React.lazy` needs a component wrapped as a default export — every page here is a named
// export, so each gets a one-line `.then()` adapter. LoginPage/QaHomePage stay static/eager
// (the two screens seen immediately after loading the app or signing in — no extra network
// round trip before first paint) along with DesktopShell/ScanLandingPage's ProtectedRoute
// wrappers, which aren't real "pages." Everything else is a secondary screen, fine to fetch on
// first visit.
const DepartmentsPage = lazy(() => import('../features/admin/pages/departments-page').then((m) => ({ default: m.DepartmentsPage })));
const SettingsPage = lazy(() => import('../features/admin/pages/settings-page').then((m) => ({ default: m.SettingsPage })));
const RolesPage = lazy(() => import('../features/admin/pages/roles-page').then((m) => ({ default: m.RolesPage })));
const ChangePasswordPage = lazy(() => import('../features/auth/pages/change-password-page').then((m) => ({ default: m.ChangePasswordPage })));
const SigningPinPage = lazy(() => import('../features/auth/pages/signing-pin-page').then((m) => ({ default: m.SigningPinPage })));
const NumberingSchemesPage = lazy(() => import('../features/admin/pages/numbering-schemes-page').then((m) => ({ default: m.NumberingSchemesPage })));
const TenantsPage = lazy(() => import('../features/admin/pages/tenants-page').then((m) => ({ default: m.TenantsPage })));
const UsersPage = lazy(() => import('../features/admin/pages/users-page').then((m) => ({ default: m.UsersPage })));
const PendingTasksPage = lazy(() => import('../features/workflow/pages/pending-tasks-page').then((m) => ({ default: m.PendingTasksPage })));
const WorkflowInstancePage = lazy(() => import('../features/workflow/pages/workflow-instance-page').then((m) => ({ default: m.WorkflowInstancePage })));
const DocumentCreatePage = lazy(() => import('../features/documents/pages/document-create-page').then((m) => ({ default: m.DocumentCreatePage })));
const DocumentDetailPage = lazy(() => import('../features/documents/pages/document-detail-page').then((m) => ({ default: m.DocumentDetailPage })));
const DocumentNewVersionPage = lazy(() => import('../features/documents/pages/document-new-version-page').then((m) => ({ default: m.DocumentNewVersionPage })));
const DocumentsPage = lazy(() => import('../features/documents/pages/documents-page').then((m) => ({ default: m.DocumentsPage })));
const ReviewDuePage = lazy(() => import('../features/documents/pages/review-due-page').then((m) => ({ default: m.ReviewDuePage })));
const CalibrationAgenciesListPage = lazy(() => import('../features/equipment/pages/calibration-agencies-list-page').then((m) => ({ default: m.CalibrationAgenciesListPage })));
const CalibrationAgencyCreatePage = lazy(() => import('../features/equipment/pages/calibration-agency-create-page').then((m) => ({ default: m.CalibrationAgencyCreatePage })));
const CalibrationAgencyDetailPage = lazy(() => import('../features/equipment/pages/calibration-agency-detail-page').then((m) => ({ default: m.CalibrationAgencyDetailPage })));
const SparePartsListPage = lazy(() => import('../features/equipment/pages/spare-parts-list-page').then((m) => ({ default: m.SparePartsListPage })));
const SparePartCreatePage = lazy(() => import('../features/equipment/pages/spare-part-create-page').then((m) => ({ default: m.SparePartCreatePage })));
const SparePartDetailPage = lazy(() => import('../features/equipment/pages/spare-part-detail-page').then((m) => ({ default: m.SparePartDetailPage })));
const EquipmentUtilizationPage = lazy(() => import('../features/equipment/pages/equipment-utilization-page').then((m) => ({ default: m.EquipmentUtilizationPage })));
const CalibrationCertificateRegistryPage = lazy(() => import('../features/equipment/pages/calibration-certificate-registry-page').then((m) => ({ default: m.CalibrationCertificateRegistryPage })));
const CalibrationDueByAgencyPage = lazy(() => import('../features/equipment/pages/calibration-due-by-agency-page').then((m) => ({ default: m.CalibrationDueByAgencyPage })));
const CalibrationDuePage = lazy(() => import('../features/equipment/pages/calibration-due-page').then((m) => ({ default: m.CalibrationDuePage })));
const EquipmentCreatePage = lazy(() => import('../features/equipment/pages/equipment-create-page').then((m) => ({ default: m.EquipmentCreatePage })));
const EquipmentDetailPage = lazy(() => import('../features/equipment/pages/equipment-detail-page').then((m) => ({ default: m.EquipmentDetailPage })));
const EquipmentListPage = lazy(() => import('../features/equipment/pages/equipment-list-page').then((m) => ({ default: m.EquipmentListPage })));
const MaintenanceQueuePage = lazy(() => import('../features/equipment/pages/maintenance-queue-page').then((m) => ({ default: m.MaintenanceQueuePage })));
const PmQueuePage = lazy(() => import('../features/equipment/pages/pm-queue-page').then((m) => ({ default: m.PmQueuePage })));
const MaterialLotCreatePage = lazy(() => import('../features/materials/pages/material-lot-create-page').then((m) => ({ default: m.MaterialLotCreatePage })));
const MaterialLotDetailPage = lazy(() => import('../features/materials/pages/material-lot-detail-page').then((m) => ({ default: m.MaterialLotDetailPage })));
const MaterialLotsListPage = lazy(() => import('../features/materials/pages/material-lots-list-page').then((m) => ({ default: m.MaterialLotsListPage })));
const DeviationCreatePage = lazy(() => import('../features/deviations/pages/deviation-create-page').then((m) => ({ default: m.DeviationCreatePage })));
const DeviationDetailPage = lazy(() => import('../features/deviations/pages/deviation-detail-page').then((m) => ({ default: m.DeviationDetailPage })));
const DeviationsListPage = lazy(() => import('../features/deviations/pages/deviations-list-page').then((m) => ({ default: m.DeviationsListPage })));
const CapaCreatePage = lazy(() => import('../features/capa/pages/capa-create-page').then((m) => ({ default: m.CapaCreatePage })));
const CapaDetailPage = lazy(() => import('../features/capa/pages/capa-detail-page').then((m) => ({ default: m.CapaDetailPage })));
const CapaListPage = lazy(() => import('../features/capa/pages/capa-list-page').then((m) => ({ default: m.CapaListPage })));
const ChangeRequestCreatePage = lazy(() => import('../features/change-control/pages/change-request-create-page').then((m) => ({ default: m.ChangeRequestCreatePage })));
const ChangeRequestDetailPage = lazy(() => import('../features/change-control/pages/change-request-detail-page').then((m) => ({ default: m.ChangeRequestDetailPage })));
const ChangeRequestsListPage = lazy(() => import('../features/change-control/pages/change-requests-list-page').then((m) => ({ default: m.ChangeRequestsListPage })));
const ReportDeviationPage = lazy(() => import('../mobile/pages/report-deviation-page').then((m) => ({ default: m.ReportDeviationPage })));
const RoomCleaningDuePage = lazy(() => import('../features/rooms/pages/room-cleaning-due-page').then((m) => ({ default: m.RoomCleaningDuePage })));
const RoomCreatePage = lazy(() => import('../features/rooms/pages/room-create-page').then((m) => ({ default: m.RoomCreatePage })));
const RoomDetailPage = lazy(() => import('../features/rooms/pages/room-detail-page').then((m) => ({ default: m.RoomDetailPage })));
const RoomsListPage = lazy(() => import('../features/rooms/pages/rooms-list-page').then((m) => ({ default: m.RoomsListPage })));
const TestRecordDetailPage = lazy(() => import('../features/test-records/pages/test-record-detail-page').then((m) => ({ default: m.TestRecordDetailPage })));
const TestRecordsPage = lazy(() => import('../features/test-records/pages/test-records-page').then((m) => ({ default: m.TestRecordsPage })));
const EmployeeRecordPage = lazy(() => import('../features/training/pages/employee-record-page').then((m) => ({ default: m.EmployeeRecordPage })));
const MyTrainingsPage = lazy(() => import('../features/training/pages/my-trainings-page').then((m) => ({ default: m.MyTrainingsPage })));
const TrainingMatrixPage = lazy(() => import('../features/training/pages/training-matrix-page').then((m) => ({ default: m.TrainingMatrixPage })));
const TrainingOverduePage = lazy(() => import('../features/training/pages/training-overdue-page').then((m) => ({ default: m.TrainingOverduePage })));
const TrainingSessionsListPage = lazy(() => import('../features/training/pages/training-sessions-list-page').then((m) => ({ default: m.TrainingSessionsListPage })));
const TrainingSessionCreatePage = lazy(() => import('../features/training/pages/training-session-create-page').then((m) => ({ default: m.TrainingSessionCreatePage })));
const TrainingSessionDetailPage = lazy(() => import('../features/training/pages/training-session-detail-page').then((m) => ({ default: m.TrainingSessionDetailPage })));

function RouteFallback() {
  return (
    <div className="space-y-4 p-6">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

export function AppRouter() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* PLT-7: mobile scan landing — no desktop shell; handles its own auth redirect so the
            scanned target survives login (SPEC.md §7.3 mobile UX). */}
        <Route path="/s/:code" element={<ScanLandingPage />} />
        <Route path="/s/:code/report-deviation" element={<ReportDeviationPage />} />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <QaHomePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        {/* PLT-1 (SPEC §5.3): change one's own password — standalone, no shell (see the page). */}
        <Route
          path="/account/password"
          element={
            <ProtectedRoute>
              <ChangePasswordPage />
            </ProtectedRoute>
          }
        />
        {/* PLT-3 (SPEC §5.2): the user's own signing PIN. */}
        <Route
          path="/account/signing-pin"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <SigningPinPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        {/* PLT-1/PLT-8 (SPEC §5.3): role permission matrix. */}
        <Route
          path="/admin/settings"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <SettingsPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/roles"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <RolesPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/departments"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DepartmentsPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/users"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <UsersPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/numbering"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <NumberingSchemesPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/tenants"
          element={
            <ProtectedRoute>
              <PlatformAdminRoute>
                <DesktopShell>
                  <TenantsPage />
                </DesktopShell>
              </PlatformAdminRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DocumentsPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DocumentCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents/review-due"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <ReviewDuePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DocumentDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/documents/:id/new-version"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DocumentNewVersionPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/my-assignments"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <MyTrainingsPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/matrix"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TrainingMatrixPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/overdue"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TrainingOverduePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/employees/:userId"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <EmployeeRecordPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/sessions"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TrainingSessionsListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/sessions/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TrainingSessionCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/training/sessions/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TrainingSessionDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <EquipmentListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <EquipmentCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/calibration/due"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CalibrationDuePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/maintenance-tasks"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <MaintenanceQueuePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/pm-tasks"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <PmQueuePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/calibration-agencies"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CalibrationAgenciesListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/calibration-agencies/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CalibrationAgencyCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/calibration-agencies/due"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CalibrationDueByAgencyPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/calibration-agencies/certificates"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CalibrationCertificateRegistryPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/calibration-agencies/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CalibrationAgencyDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/spare-parts"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <SparePartsListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/spare-parts/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <SparePartCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/spare-parts/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <SparePartDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/utilization"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <EquipmentUtilizationPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipment/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <EquipmentDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/rooms"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <RoomsListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/rooms/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <RoomCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/rooms/cleaning/due"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <RoomCleaningDuePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/rooms/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <RoomDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/materials"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <MaterialLotsListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/materials/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <MaterialLotCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/materials/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <MaterialLotDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/deviations"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DeviationsListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/deviations/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DeviationCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/deviations/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <DeviationDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/capa"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CapaListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/capa/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CapaCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/capa/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <CapaDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/change-control"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <ChangeRequestsListPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/change-control/new"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <ChangeRequestCreatePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/quality/change-control/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <ChangeRequestDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/test-records"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TestRecordsPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/test-records/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <TestRecordDetailPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/workflow/pending-tasks"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <PendingTasksPage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
        <Route
          path="/workflow/instances/:id"
          element={
            <ProtectedRoute>
              <DesktopShell>
                <WorkflowInstancePage />
              </DesktopShell>
            </ProtectedRoute>
          }
        />
      </Routes>
    </Suspense>
  );
}
