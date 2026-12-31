import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { 
  LayoutDashboard, 
  ShoppingBag, 
  Users, 
  Store, 
  Settings, 
  Shield, 
  FileText,
  BarChart,
  Box,
  Image,
  Package,
  Building,
  ShoppingCart,
  Wallet,
  FileQuestion,
  Upload,
  MessageSquare,
  HardHat,
  ShieldCheck,
  Network
} from 'lucide-react';

const menuItems = [
  {
    name: 'Dashboard',
    href: '/admin',
    icon: LayoutDashboard,
  },
  {
    name: 'Products',
    href: '/admin/products',
    icon: ShoppingBag,
  },
  {
    name: 'Catalog import',
    href: '/admin/catalog-ingestion',
    icon: Upload,
  },
  {
    name: 'Product Requests',
    href: '/admin/product-requests',
    icon: FileQuestion,
  },
  {
    name: 'Orders',
    href: '/admin/orders',
    icon: Box,
  },
  {
    name: 'RFQ Intake',
    href: '/admin/rfq-intake',
    icon: MessageSquare,
  },
  {
    name: 'Services',
    href: '/admin/services',
    icon: HardHat,
  },
  {
    name: 'RFQs',
    href: '/admin/rfqs',
    icon: FileText,
  },
  {
    name: 'Escrow & Settlements',
    href: '/admin/escrow',
    icon: Wallet,
  },
  {
    name: 'Seller Trust',
    href: '/admin/trust',
    icon: ShieldCheck,
  },
  {
    name: 'Carts',
    href: '/admin/carts',
    icon: ShoppingCart,
  },
  {
    name: 'Organisations',
    href: '/admin/organisations',
    icon: Building,
  },
  {
    name: 'Trades & categories',
    href: '/admin/taxonomy',
    icon: Network,
  },
  {
    name: 'New product requests',
    href: '/admin/product-submissions',
    icon: Package,
  },
  {
    name: 'Categories',
    href: '/admin/categories',
    icon: FileText,
  },
  {
    name: 'Subcategories',
    href: '/admin/subcategories',
    icon: FileText,
  },
  {
    name: 'AI Images',
    href: '/admin/ai-images',
    icon: Image,
  },
  {
    name: 'AI Products',
    href: '/admin/ai-products',
    icon: Package,
  },
  {
    name: 'AI Vendors',
    href: '/admin/ai-vendors',
    icon: Building,
  },
  {
    name: 'Users',
    href: '/admin/users',
    icon: Users,
  },
  {
    name: 'Sellers',
    href: '/admin/sellers',
    icon: Store,
  },
  {
    name: 'Marketplace overview',
    href: '/admin/marketplace',
    icon: BarChart,
  },
  {
    name: 'Analytics',
    href: '/admin/analytics',
    icon: BarChart,
  },
  {
    name: 'Credit terms',
    href: '/admin/credit',
    icon: Settings,
  },
  {
    name: 'Brand service',
    href: '/admin/brand-service',
    icon: Settings,
  },
  {
    name: 'Settings',
    href: '/admin/settings',
    icon: Settings,
  },
  {
    name: 'Permissions',
    href: '/admin/permissions',
    icon: Shield,
  },
  {
    name: 'Reports',
    href: '/admin/reports',
    icon: FileText,
  },
];

const AdminSidebar: React.FC = () => {
  const { pathname } = useLocation();
  
  return (
    <div className="h-full py-8 px-4">
      <div className="mb-8">
        <h2 className="text-lg font-bold text-foreground">Admin Console</h2>
        <p className="text-sm text-muted-foreground">Manage your marketplace</p>
      </div>
      
      <nav className="space-y-1">
        {menuItems.map((item) => {
          const isActive = pathname === item.href || (item.href !== "/admin" && pathname.startsWith(`${item.href}/`));
          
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
            </Link>
          );
        })}
      </nav>
    </div>
  );
};

export default AdminSidebar;
