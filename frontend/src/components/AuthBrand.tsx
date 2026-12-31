import BrandMark from './BrandMark';

/**
 * The name over the door of every signed-out page — sign in, register, reset,
 * verify, invite — so a page reached from an email link says where it is
 * before it says what it wants.
 */
function AuthBrand() {
  return (
    <div className="auth-brand">
      <BrandMark size={28} />
      <span>Redworks</span>
    </div>
  );
}

export default AuthBrand;
