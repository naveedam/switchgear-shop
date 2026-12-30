import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu as MenuIcon } from 'lucide-react';
import Logo from '@/components/brand/Logo';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import AuthModal from '../auth/AuthModal';
import NavCartButton from './NavCartButton';
import NavUserMenu from './NavUserMenu';
import { useAuth } from '@/contexts/AuthContext';
import { PARENT_BRAND, VERTICAL_BRAND } from '@/config/brand';

/** Header used on the platform's own domain: no electrical menus, no switchgear search. */
const LINKS: { to: string; label: string; external?: boolean }[] = [
  { to: '/', label: 'All trades' },
  { to: '/platform/products', label: 'Products' },
  { to: '/buyer/projects', label: 'Projects & BOQs' },
  { to: '/workspace', label: 'Workspace' },
  { to: '/register?role=seller', label: 'Sell with us' },
  { to: VERTICAL_BRAND.url, label: `Electrical · ${VERTICAL_BRAND.name}`, external: true },
];

const PlatformNavBar: React.FC = () => {
  const { logout } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const item = (l: (typeof LINKS)[number], cls: string) =>
    l.external ? <a href={l.to} className={cls}>{l.label}</a> : <Link to={l.to} className={cls}>{l.label}</Link>;

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="container-wide">
          <nav className="flex h-16 items-center justify-between gap-4" aria-label="Main">
            <Link to="/" className="flex shrink-0 items-center text-primary" aria-label={`${PARENT_BRAND.name} home`}><Logo /></Link>
            <ul className="hidden items-center gap-1 lg:flex">
              {LINKS.map((l) => <li key={l.label}>{item(l, 'px-3 py-2 text-sm font-medium text-foreground hover:text-primary')}</li>)}
            </ul>
            <div className="flex items-center gap-2">
              <div className="hidden md:flex md:items-center md:gap-2">
                <NavCartButton />
                <NavUserMenu onSignIn={() => setAuthOpen(true)} onLogout={() => logout()} />
              </div>
              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu"><MenuIcon className="h-5 w-5" /></Button>
                </SheetTrigger>
                <SheetContent side="right" className="w-[85vw] max-w-xs">
                  <SheetHeader><SheetTitle>{PARENT_BRAND.name}</SheetTitle></SheetHeader>
                  <ul className="mt-6 space-y-1">
                    {LINKS.map((l) => <li key={l.label}><SheetClose asChild>{item(l, 'block rounded-md px-3 py-2.5 text-base hover:bg-secondary')}</SheetClose></li>)}
                  </ul>
                  <div className="mt-6 flex items-center gap-2 border-t pt-4 md:hidden">
                    <NavCartButton />
                    <NavUserMenu onSignIn={() => setAuthOpen(true)} onLogout={() => logout()} />
                  </div>
                </SheetContent>
              </Sheet>
            </div>
          </nav>
        </div>
      </header>
      <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} />
    </>
  );
};

export default PlatformNavBar;
