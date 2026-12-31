import { NavDropdown } from 'react-bootstrap';
import { install, useInstallable } from './install';

/** Shown only while the browser is offering to install Redworks. */
function InstallMenuItem() {
  if (!useInstallable()) return null;
  return (
    <NavDropdown.Item onClick={() => void install()}>Install Redworks</NavDropdown.Item>
  );
}

export default InstallMenuItem;
