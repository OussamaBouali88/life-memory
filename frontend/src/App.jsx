import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { AssistantPage } from './pages/AssistantPage.jsx';
import { CategoriesPage } from './pages/CategoriesPage.jsx';
import { CreateMemoryPage } from './pages/CreateMemoryPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { ExplorePage } from './pages/ExplorePage.jsx';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.jsx';
import { LandingPage } from './pages/LandingPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { MemoriesPage } from './pages/MemoriesPage.jsx';
import { MemoryDetailsPage } from './pages/MemoryDetailsPage.jsx';
import { ProfilePage } from './pages/ProfilePage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { ResetPasswordPage } from './pages/ResetPasswordPage.jsx';
import { StatisticsPage } from './pages/StatisticsPage.jsx';
import { TagsPage } from './pages/TagsPage.jsx';
import { TimelinePage } from './pages/TimelinePage.jsx';
import { VerifyEmailPage } from './pages/VerifyEmailPage.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />

          {/* Application shell (LM-234) */}
          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="memories" element={<MemoriesPage />} />
            <Route path="memories/new" element={<CreateMemoryPage />} />
            <Route path="memories/:id" element={<MemoryDetailsPage />} />
            <Route path="timeline" element={<TimelinePage />} />
            <Route path="assistant" element={<AssistantPage />} />
            <Route path="explore" element={<ExplorePage />} />
            <Route path="statistics" element={<StatisticsPage />} />
            <Route path="categories" element={<CategoriesPage />} />
            <Route path="tags" element={<TagsPage />} />
            <Route path="settings" element={<ProfilePage />} />
            <Route path="profile" element={<Navigate to="/settings" replace />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
