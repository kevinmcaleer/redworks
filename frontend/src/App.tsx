import './App.css';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './hooks/AuthProvider';
import Layout from './components/Layout';
import RequireAuth from './components/RequireAuth';
import RequireAdmin from './components/RequireAdmin';
import Landscape from './pages/Landscape';
import Blueprint from './pages/Blueprint';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import VerifyEmail from './pages/VerifyEmail';
import Admin from './pages/Admin';
import AcceptInvite from './pages/AcceptInvite';
import Catalogue from './pages/Catalogue';
import DocumentPage from './pages/DocumentPage';
import Glossary from './pages/Glossary';
import Library from './pages/Library';
import Search from './pages/Search';
import ActivityStream from './pages/ActivityStream';
import NotFound from './pages/NotFound';
import AppNotice from './pwa/AppNotice';

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Reachable without a session. */}
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          {/* Verification is opened from an email, possibly while signed out. */}
          <Route path="/verify-email" element={<VerifyEmail />} />
          {/* Opened from an invitation email, possibly before signing up. */}
          <Route path="/accept-invite" element={<AcceptInvite />} />

          <Route element={<RequireAuth />}>
            <Route path="/" element={<Layout />}>
              {/* The organisation as levels: the top, then each area, each
                  drawn from what is inside it. Each also shows as its
                  documents and as a table of its processes. */}
              <Route index element={<Landscape />} />
              <Route path="areas/:areaId" element={<Landscape />} />
              <Route path="list" element={<Landscape view="list" />} />
              <Route path="areas/:areaId/list" element={<Landscape view="list" />} />
              {/* A blueprint is three views of one process. Without a view in
                  the address the Discovery Map opens, because capture comes
                  before drawing. */}
              <Route path="maps/:mapId" element={<Blueprint />} />
              <Route path="maps/:mapId/:view" element={<Blueprint />} />
              {/* Everyone reads the glossary; curating it is admin work,
                  decided inside the page rather than by the route. */}
              <Route path="glossary" element={<Glossary />} />
              <Route path="systems" element={<Catalogue />} />
              <Route path="documents" element={<Landscape view="documents" />} />
              <Route path="documents/:documentId" element={<DocumentPage />} />
              <Route
                path="areas/:areaId/documents"
                element={<Landscape view="documents" />}
              />
              <Route path="library" element={<Library />} />
              <Route path="search" element={<Search />} />
              <Route path="activity" element={<ActivityStream />} />
              <Route element={<RequireAdmin />}>
                <Route path="admin" element={<Admin />} />
              </Route>
            </Route>
          </Route>

          {/* Outside RequireAuth: a wrong address is not a reason to demand a
              session first. */}
          <Route path="*" element={<NotFound />} />
        </Routes>
        <AppNotice />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
