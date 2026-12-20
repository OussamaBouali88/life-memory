import { BarChart3, CalendarDays, Compass, NotebookPen } from 'lucide-react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { AssistantPage } from './pages/AssistantPage.jsx';
import { ComingSoonPage } from './pages/ComingSoonPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.jsx';
import { LandingPage } from './pages/LandingPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { ProfilePage } from './pages/ProfilePage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { ResetPasswordPage } from './pages/ResetPasswordPage.jsx';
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
            <Route
              path="memories"
              element={
                <ComingSoonPage
                  title="My Memories"
                  description="Every moment you have saved, in one browsable library."
                  Icon={NotebookPen}
                  items={[
                    'Grid and list views with photo thumbnails',
                    'Categories, tags and favourites to keep things tidy',
                    'Filters for date, place, category and media type',
                  ]}
                />
              }
            />
            <Route
              path="timeline"
              element={
                <ComingSoonPage
                  title="Timeline"
                  description="Walk through your life week by week, month by month, year by year."
                  Icon={CalendarDays}
                  items={[
                    'Weekly, monthly and yearly perspectives',
                    'Date and year navigation that remembers where you were',
                    '“On this day” highlights from your past',
                  ]}
                />
              }
            />
            <Route path="assistant" element={<AssistantPage />} />
            <Route
              path="explore"
              element={
                <ComingSoonPage
                  title="Explore My Past"
                  description="Search and filter your memories to rediscover forgotten chapters."
                  Icon={Compass}
                  items={[
                    'Keyword search across titles and descriptions',
                    'Date, category, tag and media-type filters',
                    'Results you can sort by relevance, date or place',
                  ]}
                />
              }
            />
            <Route
              path="statistics"
              element={
                <ComingSoonPage
                  title="Statistics"
                  description="A gentle, data-driven view of the shape of your story."
                  Icon={BarChart3}
                  items={[
                    'Memories per month, year and category',
                    'The places and people that appear most',
                    'Private by default — only you see your numbers',
                  ]}
                />
              }
            />
            <Route path="settings" element={<ProfilePage />} />
            <Route path="profile" element={<Navigate to="/settings" replace />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
