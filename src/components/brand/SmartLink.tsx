import React from 'react';
import { Link } from 'react-router-dom';

/** A router link for paths on this site, a plain link for full addresses on another site. */
const SmartLink: React.FC<{ to: string; className?: string; children: React.ReactNode }> = ({ to, className, children }) =>
  /^https?:\/\//.test(to)
    ? <a href={to} className={className}>{children}</a>
    : <Link to={to} className={className}>{children}</Link>;

export default SmartLink;
