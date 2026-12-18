import { createBrowserRouter } from "react-router-dom";
import { Navigate } from "react-router-dom";
import { LoginPage } from "@/features/auth/LoginPage";
import { ForgotPasswordPage } from "@/features/auth/ForgotPasswordPage";
import { ResetPasswordPage } from "@/features/auth/ResetPasswordPage";
import { AcceptInvitationPage } from "@/features/auth/AcceptInvitationPage";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { RequireAccess } from "@/components/RequireAccess";
import { DashboardLayout } from "@/app/DashboardLayout";
import { DashboardHome } from "@/app/DashboardHome";
import { CustomersPage } from "@/features/crm/CustomersPage";
import { CustomerDetailPage } from "@/features/crm/CustomerDetailPage";
import { ProjectsPage } from "@/features/field-ops/ProjectsPage";
import { REVIEW_INBOX_PERMISSIONS, ReviewInboxPage } from "@/features/review/ReviewInboxPage";
import { ChecklistTemplatesPage } from "@/features/field-ops/ChecklistTemplatesPage";
import { ProjectDetailPage } from "@/features/field-ops/ProjectDetailPage";
import { TechnicianMonitorPage } from "@/features/field-ops/TechnicianMonitorPage";
import { AgendaPage } from "@/features/field-ops/AgendaPage";
import { WorksCalendarPage } from "@/features/warehouse/WorksCalendarPage";
import { InvoicesPage } from "@/features/billing/InvoicesPage";
import { ClaimDetailPage } from "@/features/billing/ClaimDetailPage";
import { QuoteDetailPage } from "@/features/billing/QuoteDetailPage";
import { ProgramsPage } from "@/features/programs/ProgramsPage";
import { VersionEditorPage } from "@/features/programs/VersionEditorPage";
import { SalesHomePage } from "@/features/sales/SalesHomePage";
import { VisitPage } from "@/features/sales/VisitPage";
import { CaseFormPage } from "@/features/sales/CaseFormPage";
import { CasesBoardPage } from "@/features/sales/CasesBoardPage";
import { CaseReviewPage } from "@/features/sales/CaseReviewPage";
import { NotificationsPage } from "@/features/notifications/NotificationsPage";
import { CampaignsPage } from "@/features/notifications/CampaignsPage";
import { ExpensesPage } from "@/features/finance/ExpensesPage";
import { PayablesPage } from "@/features/finance/PayablesPage";
import { FinanceClosePage } from "@/features/finance/FinanceClosePage";
import { AccountingPage } from "@/features/accounting/AccountingPage";
import { ReportsPage } from "@/features/finance/ReportsPage";
import { PermitsPage } from "@/features/finance/PermitsPage";
import { UsersPage } from "@/features/users/UsersPage";
import { AuditLogPage } from "@/features/audit/AuditLogPage";
import { QuickBooksPage } from "@/features/quickbooks/QuickBooksPage";
import { CompanyPage } from "@/features/organization/CompanyPage";
import { RolesPage } from "@/features/roles/RolesPage";
import { CustomerSignaturePage } from "@/features/field-ops/CustomerSignaturePage";
import { WarehouseStockPage } from "@/features/warehouse/WarehouseStockPage";
import { WarehouseItemsPage } from "@/features/warehouse/WarehouseItemsPage";
import { WarehouseReleasesPage } from "@/features/warehouse/WarehouseReleasesPage";
import { WarehouseMovementsPage } from "@/features/warehouse/WarehouseMovementsPage";
import { WarehouseKitsPage } from "@/features/warehouse/WarehouseKitsPage";
import { WarehousePurchasingPage } from "@/features/warehouse/WarehousePurchasingPage";
import { CostTemplatesPage } from "@/features/warehouse/CostTemplatesPage";
import { WarehouseSerialsPage } from "@/features/warehouse/WarehouseSerialsPage";
import { WarehouseReceiptsPage } from "@/features/warehouse/WarehouseReceiptsPage";
import { WarehouseCountsPage } from "@/features/warehouse/WarehouseCountsPage";
import { ProfilePage } from "@/features/auth/ProfilePage";
import { MyShiftPage } from "@/features/attendance/MyShiftPage";
import { ShiftPlannerPage } from "@/features/attendance/ShiftPlannerPage";
import { AttendanceDashboardPage } from "@/features/attendance/AttendanceDashboardPage";
import { AttendanceReviewPage } from "@/features/attendance/AttendanceReviewPage";
import { PayrollPage } from "@/features/attendance/PayrollPage";
import { OperationsMapPage } from "@/features/map/OperationsMapPage";
import { BankingPage } from "@/features/payments/BankingPage";
import { PayInvoicePage } from "@/features/payments/PayInvoicePage";
import { PublicQuotePage } from "@/features/billing/PublicQuotePage";
import { DispatchBoardPage } from "@/features/field-ops/DispatchBoardPage";
import { ElectricalInspectionsPage } from "@/features/field-ops/ElectricalInspections";
import { PublicLanguageBar } from "@/components/PublicLanguageBar";

/**
 * Cada ruta declara qué módulo o permiso la habilita.
 *
 * Sin esto, cualquier usuario con sesión podía abrir `/invoices` o `/users`
 * escribiendo la dirección: la API rechazaba cada consulta con 403, pero la
 * pantalla se montaba igual y quedaba una tabla vacía sin explicación.
 */
export const router = createBrowserRouter([
  { path: "/login", element: <LoginPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  { path: "/accept-invitation", element: <AcceptInvitationPage /> },
  { path: "/customer-signature", element: <PublicLanguageBar><CustomerSignaturePage /></PublicLanguageBar> },
  // Factura en línea del cliente, sin sesión (pagos, spec 2026-10-25).
  { path: "/pagar/:token", element: <PublicLanguageBar><PayInvoicePage /></PublicLanguageBar> },
  { path: "/cotizacion/:token", element: <PublicLanguageBar><PublicQuotePage /></PublicLanguageBar> },
  {
    path: "/",
    element: (
      <ProtectedRoute>
        <DashboardLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <DashboardHome /> },
      { path: "profile", element: <ProfilePage /> },
      {
        path: "customers",
        element: (
          <RequireAccess permission="customers.read" moduleLabel="Customers">
            <CustomersPage />
          </RequireAccess>
        ),
      },
      {
        path: "customers/:customerId",
        element: (
          <RequireAccess permission="customers.read" moduleLabel="Customers">
            <CustomerDetailPage />
          </RequireAccess>
        ),
      },
      {
        path: "projects",
        element: (
          <RequireAccess permission={["projects.read_all", "projects.read_assigned"]} moduleLabel="Jobs and installation">
            <ProjectsPage />
          </RequireAccess>
        ),
      },
      {
        path: "review",
        element: (
          <RequireAccess permission={[...REVIEW_INBOX_PERMISSIONS]} moduleLabel="To review">
            <ReviewInboxPage />
          </RequireAccess>
        ),
      },
      // Las colas viven ahora como pestañas de «Por revisar».
      { path: "acta-reviews", element: <Navigate to="/review?tab=actas" replace /> },
      {
        path: "projects/:projectId",
        element: (
          <RequireAccess permission={["projects.read_all", "projects.read_assigned"]} moduleLabel="Jobs and installation">
            <ProjectDetailPage />
          </RequireAccess>
        ),
      },
      {
        path: "works-calendar",
        element: (
          <RequireAccess permission={["projects.read_all", "dispatch.manage", "daylogs.manage"]} moduleLabel="the job calendar">
            <WorksCalendarPage />
          </RequireAccess>
        ),
      },
      {
        path: "dispatch",
        element: (
          <RequireAccess permission="dispatch.manage" moduleLabel="dispatch">
            <DispatchBoardPage />
          </RequireAccess>
        ),
      },
      {
        path: "electrical-inspections",
        element: (
          <RequireAccess permission={["dispatch.manage", "checklists.complete", "electrical_inspections.schedule"]} moduleLabel="electrical inspections">
            <ElectricalInspectionsPage />
          </RequireAccess>
        ),
      },
      {
        path: "my-schedule",
        element: (
          <RequireAccess permission={["dispatch.read_own", "dispatch.manage"]} moduleLabel="the schedule">
            <AgendaPage />
          </RequireAccess>
        ),
      },
      {
        path: "technician-monitor",
        element: (
          <RequireAccess permission="dashboards.operations" moduleLabel="the technician monitor">
            <TechnicianMonitorPage />
          </RequireAccess>
        ),
      },
      {
        path: "invoices",
        element: (
          <RequireAccess permission="invoices.read" moduleLabel="Invoicing and payments">
            <InvoicesPage />
          </RequireAccess>
        ),
      },
      {
        path: "sales",
        element: (
          <RequireAccess permission="cases.create" moduleLabel="My day">
            <SalesHomePage />
          </RequireAccess>
        ),
      },
      {
        path: "sales/visit",
        element: (
          <RequireAccess permission="cases.create" moduleLabel="site visits">
            <VisitPage />
          </RequireAccess>
        ),
      },
      {
        path: "cases",
        element: (
          <RequireAccess permission={["cases.read_own", "cases.read_all"]} moduleLabel="Projects">
            <CasesBoardPage />
          </RequireAccess>
        ),
      },
      {
        path: "expenses",
        element: (
          <RequireAccess permission={["expenses.create_own", "expenses.read_all", "expenses.approve"]} moduleLabel="Field expenses">
            <ExpensesPage />
          </RequireAccess>
        ),
      },
      {
        path: "payables",
        element: (
          <RequireAccess permission={["payables.manage", "suppliers.manage", "payables.approve"]} moduleLabel="Vendors and bills">
            <PayablesPage />
          </RequireAccess>
        ),
      },
      {
        path: "accounting",
        element: (
          <RequireAccess permission="accounting.read" moduleLabel="Accounting">
            <AccountingPage />
          </RequireAccess>
        ),
      },
      {
        path: "finance-close",
        element: (
          <RequireAccess permission={["reconciliation.manage", "profitability.read"]} moduleLabel="Reconciliation and profitability">
            <FinanceClosePage />
          </RequireAccess>
        ),
      },
      {
        path: "reports",
        element: (
          <RequireAccess permission={"reports.view"} moduleLabel="Reports">
            <ReportsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.manage", "warehouse.count"]} moduleLabel="Warehouse">
            <WarehouseStockPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/items",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.manage", "warehouse.count"]} moduleLabel="Warehouse">
            <WarehouseItemsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/releases",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.request_release", "warehouse.approve_release",
            "warehouse.deliver", "warehouse.manage"]} moduleLabel="Warehouse">
            <WarehouseReleasesPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/movements",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.manage", "warehouse.count"]} moduleLabel="Warehouse">
            <WarehouseMovementsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/receipts",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.manage", "payables.manage"]} moduleLabel="Warehouse">
            <WarehouseReceiptsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/counts",
        element: (
          <RequireAccess permission={["warehouse.count"]} moduleLabel="Warehouse">
            <WarehouseCountsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/serials",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.manage", "warehouse.count"]} moduleLabel="Warehouse">
            <WarehouseSerialsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/kits",
        element: (
          <RequireAccess permission={["warehouse.read", "warehouse.kits_manage", "warehouse.manage"]} moduleLabel="Warehouse">
            <WarehouseKitsPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/purchasing",
        element: (
          <RequireAccess permission={["budgets.manage", "budgets.approve", "warehouse.read"]} moduleLabel="Warehouse">
            <WarehousePurchasingPage />
          </RequireAccess>
        ),
      },
      {
        path: "warehouse/cost-templates",
        element: (
          <RequireAccess permission={["budgets.manage"]} moduleLabel="Warehouse">
            <CostTemplatesPage />
          </RequireAccess>
        ),
      },
      {
        path: "permits",
        element: (
          <RequireAccess permission={["permits.manage", "inspections.manage", "projects.read_all"]} moduleLabel="Permits and inspections">
            <PermitsPage />
          </RequireAccess>
        ),
      },
      {
        path: "campaigns",
        element: (
          <RequireAccess permission="notifications.manage" moduleLabel="Campaigns">
            <CampaignsPage />
          </RequireAccess>
        ),
      },
      {
        path: "notifications",
        element: (
          <RequireAccess permission={["notifications.read_own", "notifications.manage"]} moduleLabel="Notifications">
            <NotificationsPage />
          </RequireAccess>
        ),
      },
      {
        path: "checklists",
        element: (
          <RequireAccess permission="checklists.manage" moduleLabel="Installation checklists">
            <ChecklistTemplatesPage />
          </RequireAccess>
        ),
      },
      {
        path: "cases/:caseId/review",
        element: (
          <RequireAccess permission={["cases.review", "cases.approve", "documents.review"]} moduleLabel="project review">
            <CaseReviewPage />
          </RequireAccess>
        ),
      },
      {
        path: "documents",
        element: <Navigate to="/review" replace />,
      },
      {
        path: "cases/:caseId/form",
        element: (
          <RequireAccess permission={["cases.read_own", "cases.read_all"]} moduleLabel="Projects">
            <CaseFormPage />
          </RequireAccess>
        ),
      },
      {
        path: "programs",
        element: (
          <RequireAccess permission="programs.manage" moduleLabel="Program settings">
            <ProgramsPage />
          </RequireAccess>
        ),
      },
      {
        path: "programs/versions/:versionId",
        element: (
          <RequireAccess permission="programs.manage" moduleLabel="Program settings">
            <VersionEditorPage />
          </RequireAccess>
        ),
      },
      {
        path: "invoices/claims/:claimId",
        element: (
          <RequireAccess permission="invoices.read" moduleLabel="Invoicing and payments">
            <ClaimDetailPage />
          </RequireAccess>
        ),
      },
      {
        path: "invoices/quotes/:quoteId",
        element: (
          <RequireAccess permission="quotes.manage" moduleLabel="Estimates">
            <QuoteDetailPage />
          </RequireAccess>
        ),
      },
      {
        path: "users",
        element: (
          <RequireAccess permission={["users.manage", "users.set_password"]} moduleLabel="Users and roles">
            <UsersPage />
          </RequireAccess>
        ),
      },
      {
        path: "roles",
        element: (
          <RequireAccess permission="roles.manage" moduleLabel="Roles and permissions">
            <RolesPage />
          </RequireAccess>
        ),
      },
      {
        path: "quickbooks",
        element: (
          <RequireAccess permission="quickbooks.manage" moduleLabel="QuickBooks">
            <QuickBooksPage />
          </RequireAccess>
        ),
      },
      {
        path: "company",
        element: (
          <RequireAccess permission="organization.manage" moduleLabel="Company details">
            <CompanyPage />
          </RequireAccess>
        ),
      },
      {
        path: "audit-log",
        element: (
          <RequireAccess permission="audit.read" moduleLabel="Audit log">
            <AuditLogPage />
          </RequireAccess>
        ),
      },
      // Cualquier dirección que no existe (o una entrada del menú aún sin pantalla) vuelve al inicio.
      // Turnos, asistencia, nómina y mapa operativo (spec 2026-10-24-turnos-mapa).
      {
        path: "my-shift",
        element: <RequireAccess permission={["attendance.clock"]} moduleLabel="My shift"><MyShiftPage /></RequireAccess>,
      },
      {
        path: "shifts",
        element: (
          <RequireAccess permission={["shifts.manage", "attendance.review"]} moduleLabel="the shift schedule">
            <ShiftPlannerPage />
          </RequireAccess>
        ),
      },
      {
        path: "attendance",
        element: (
          <RequireAccess permission={["attendance.dashboard"]} moduleLabel="the attendance dashboard">
            <AttendanceDashboardPage />
          </RequireAccess>
        ),
      },
      {
        path: "attendance-review",
        element: (
          <RequireAccess permission={["attendance.review"]} moduleLabel="attendance exceptions and hours">
            <AttendanceReviewPage />
          </RequireAccess>
        ),
      },
      {
        path: "payroll",
        element: <RequireAccess permission={["attendance.dashboard"]} moduleLabel="payroll"><PayrollPage /></RequireAccess>,
      },
      {
        path: "operations-map",
        element: (
          <RequireAccess permission={["locations.view", "projects.read_assigned"]} moduleLabel="the operations map">
            <OperationsMapPage />
          </RequireAccess>
        ),
      },
      {
        path: "banking",
        element: <RequireAccess permission={["bankfeeds.manage"]} moduleLabel="banking"><BankingPage /></RequireAccess>,
      },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);
