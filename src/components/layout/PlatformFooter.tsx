import React from 'react';
import { Link } from 'react-router-dom';
import Logo from '@/components/brand/Logo';
import { PARENT_BRAND, PARENT_CONTACT, VERTICAL_BRAND } from '@/config/brand';

/** Footer used on the platform's own domain. Contact details come from Vercel settings. */
const PlatformFooter: React.FC = () => (
  <footer className="bg-primary text-primary-foreground">
    <div className="container-wide grid gap-10 py-12 md:grid-cols-3">
      <div>
        <Link to="/" className="mb-4 inline-block"><Logo inverted /></Link>
        <p className="max-w-xs text-sm text-primary-foreground/70">{PARENT_BRAND.tagline}</p>
      </div>
      <div>
        <h2 className="mb-4 font-display text-lg font-semibold">Platform</h2>
        <ul className="space-y-2.5 text-sm text-primary-foreground/70">
          <li><Link to="/" className="hover:text-primary-foreground">All trades</Link></li>
          <li><Link to="/buyer/projects" className="hover:text-primary-foreground">Projects & BOQs</Link></li>
          <li><Link to="/register?role=seller" className="hover:text-primary-foreground">Sell with us</Link></li>
          <li><a href={VERTICAL_BRAND.url} className="hover:text-primary-foreground">Electrical at {VERTICAL_BRAND.name}</a></li>
        </ul>
      </div>
      <div>
        <h2 className="mb-4 font-display text-lg font-semibold">Contact</h2>
        <ul className="space-y-2.5 text-sm text-primary-foreground/70">
          {PARENT_CONTACT.email && <li><a href={`mailto:${PARENT_CONTACT.email}`} className="break-all hover:text-primary-foreground">{PARENT_CONTACT.email}</a></li>}
          {PARENT_CONTACT.phone && <li><a href={`tel:${PARENT_CONTACT.phone.replace(/\s/g, '')}`} className="hover:text-primary-foreground">{PARENT_CONTACT.phone}</a></li>}
          {!PARENT_CONTACT.email && !PARENT_CONTACT.phone && <li>Bengaluru, India</li>}
        </ul>
      </div>
    </div>
    <div className="border-t border-primary-foreground/10">
      <div className="container-wide flex flex-wrap items-center justify-between gap-3 py-5 text-sm text-primary-foreground/50">
        <span>© {new Date().getFullYear()} {PARENT_BRAND.name}. All rights reserved.</span>
        <span className="flex gap-4">
          <Link to="/terms" className="hover:text-primary-foreground">Terms</Link>
          <Link to="/privacy" className="hover:text-primary-foreground">Privacy</Link>
        </span>
      </div>
    </div>
  </footer>
);

export default PlatformFooter;
