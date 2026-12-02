import './globals.css';
import NavBar from '../components/NavBar';
import NavigationTracker from '../components/NavigationTracker';
import SessionExpiry from '../components/SessionExpiry';
import LoginHeartbeat from '../components/LoginHeartbeat';
import PokerRemovalNotices from '../components/PokerRemovalNotices';

export const metadata = {
  title: 'SSU Starter App',
  description: 'Next.js + Tailwind + Supabase starter for students',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <NavBar />
        {/* SRS-108.7: remembers the pages visited, for the back buttons. */}
        <NavigationTracker />
        {/* SRS-105.7: signs the player out in every tab when the login ends. */}
        <SessionExpiry />
        {/* SRS-103.5: logs the tab out when the account logs in elsewhere. */}
        <LoginHeartbeat />
        {/* SRS-9.12: why they lost a poker seat while they were away. */}
        <PokerRemovalNotices />
        {children}
      </body>
    </html>
  );
}
