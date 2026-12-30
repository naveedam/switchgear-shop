import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { 
  LayoutDashboard, 
  Package, 
  PackagePlus,
  ShoppingBag, 
  FileText,
  Wallet,
  MessageSquare,
  BarChart, 
  Settings, 
  HelpCircle,
  BadgePercent,
  Tags,
  Boxes,
  Undo2,
  Wrench,
  Users,
  LifeBuoy
} from 'lucide-react';

const menuItems = [
  {
    name: 'Dashboard',
    href: '/seller',
    icon: LayoutDashboard,
  },
  {
    name: 'Inventory',
    href: '/seller/inventory',
    icon: PackagePlus,
    badge: 'New',
  },
  {
    name: 'My Products',
    href: '/seller/products',
    icon: Package,
  },
  {
    name: 'Catalogue & prices',
    href: '/seller/offers',
    icon: Tags,
  },
  {
    name: 'Stock',
    href: '/seller/stock',
    icon: Boxes,
  },
  {
    name: 'Pricing & Trust',
    href: '/seller/pricing',
    icon: BadgePercent,
    badge: 'New',
  },
  {
    name: 'Group deals',
    href: '/seller/group-deals',
    icon: Users,
  },
  {
    name: 'Orders',
    href: '/seller/orders',
    icon: ShoppingBag,
  },
  {
    name: 'Returns',
    href: '/seller/returns',
    icon: Undo2,
  },
  {
    name: 'Installations',
    href: '/seller/installations',
    icon: Wrench,
  },
  {
    name: 'Service requests',
    href: '/seller/service',
    icon: LifeBuoy,
  },
  {
    name: 'Invoices',
    href: '/seller/invoices',
    icon: FileText,
  },
  {
    name: 'Settlements',
    href: '/seller/settlements',
    icon: Wallet,
  },
  {
    name: 'RFQs',
    href: '/seller/rfqs',
    icon: MessageSquare,
  },
  {
    name: 'Analytics',
    href: '/seller/analytics',
    icon: BarChart,
  },
  {
    name: 'Settings',
    href: '/seller/settings',
    icon: Settings,
  },
  {
    name: 'Help',
    href: '/support',
    icon: HelpCircle,
  },
];

const SellerSidebar: React.FC = () => {
  const { pathname } = useLocation();
  
  return (
    <div className="h-full py-8 px-4">
      <div className="mb-8">
        <h2 className="text-lg font-bold text-gray-900">Seller Dashboard</h2>
        <p className="text-sm text-gray-500">Manage your products and sales</p>
      </div>
      
      <nav className="space-y-1">
        {menuItems.map((item) => {
          const isActive = pathname === item.href || (item.href !== '/seller' && pathname.startsWith(item.href));
          
          return (
            <Link
              key={item.name}
              to={item.href}
              className={cn(
                "flex items-center px-3 py-2 text-sm font-medium rounded-md",
                isActive
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-accent"
              )}
            >
              <item.icon 
                className={cn(
                  "mr-3 h-5 w-5",
                  isActive ? "text-primary" : "text-muted-foreground"
                )} 
              />
              {item.name}
              {'badge' in item && item.badge && (
                <span className="ml-auto text-xs bg-primary text-primary-foreground px-1.5 py-0.5 rounded">
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </div>
  );
};

export default SellerSidebar;
