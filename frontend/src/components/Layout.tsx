import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Alert, Button, Container, Nav, Navbar, NavDropdown } from 'react-bootstrap';
import { authApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import AppSwitcher from './AppSwitcher';
import BrandMark from './BrandMark';
import NotificationsBell from './NotificationsBell';
import InstallMenuItem from '../pwa/InstallMenuItem';
import OrganizationSwitcher from './OrganizationSwitcher';

/** Pages for now and then, kept in the account menu. */
const ELSEWHERE = [
  { to: '/library', label: 'Library' },
  { to: '/search', label: 'Search' },
  { to: '/activity', label: 'Activity' },
  { to: '/glossary', label: 'Glossary' },
];

function VerificationBanner() {
  const { user, isVerified } = useAuth();
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

  if (!user || isVerified) return null;

  const resend = async () => {
    setState('sending');
    try {
      await authApi.resendVerification();
      setState('sent');
    } catch {
      setState('failed');
    }
  };

  return (
    <Alert variant="warning" className="mb-0 rounded-0 d-flex align-items-center gap-3">
      <div className="flex-grow-1">
        <strong>Confirm your email address.</strong> We sent a link to{' '}
        {user.email}. Until you confirm it you can look around but not make
        changes.
      </div>
      {state === 'sent' ? (
        <span className="text-success fw-bold">Link sent</span>
      ) : (
        <Button
          variant="warning"
          size="sm"
          onClick={() => void resend()}
          disabled={state === 'sending'}
        >
          {state === 'failed' ? 'Try again' : 'Resend link'}
        </Button>
      )}
    </Alert>
  );
}

function Layout() {
  const navigate = useNavigate();
  const { user, isAdmin, signOut } = useAuth();

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="layout">
      <Navbar bg="dark" variant="dark" expand="lg">
        <Container fluid>
          <AppSwitcher />
          <Navbar.Brand as={Link} to="/">
            <BrandMark />
            Redworks
          </Navbar.Brand>
          <Navbar.Toggle aria-controls="main-navbar" />
          <Navbar.Collapse id="main-navbar">
            <Nav className="me-auto">
              <OrganizationSwitcher />
              {/* NavLink, so the page you are on carries the red underline. */}
              <Nav.Link as={NavLink} to="/" end>
                Processes
              </Nav.Link>
              <Nav.Link as={NavLink} to="/systems">
                Systems, roles and documents
              </Nav.Link>
            </Nav>
            <Nav>
              <NotificationsBell />
              <NavDropdown
                title={user?.display_name || user?.email || 'Account'}
                id="account-dropdown"
                align="end"
              >
                <NavDropdown.ItemText className="text-muted small">
                  {user?.email}
                  {user?.organization_name && (
                    <div>
                      {user.organization_name} · {user.role}
                    </div>
                  )}
                </NavDropdown.ItemText>
                <NavDropdown.Divider />
                {ELSEWHERE.map((page) => (
                  <NavDropdown.Item key={page.to} as={Link} to={page.to}>
                    {page.label}
                  </NavDropdown.Item>
                ))}
                {isAdmin && (
                  <NavDropdown.Item as={Link} to="/admin">
                    People and settings
                  </NavDropdown.Item>
                )}
                <NavDropdown.Divider />
                <InstallMenuItem />
                <NavDropdown.Item onClick={() => void handleSignOut()}>
                  Sign out
                </NavDropdown.Item>
              </NavDropdown>
            </Nav>
          </Navbar.Collapse>
        </Container>
      </Navbar>
      <VerificationBanner />
      <Outlet />
    </div>
  );
}

export default Layout;
