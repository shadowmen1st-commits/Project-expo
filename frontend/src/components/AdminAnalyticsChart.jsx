import React from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const chartData = [
    { name: 'Mon', Revenue: 4000, Commission: 400 },
    { name: 'Tue', Revenue: 5500, Commission: 550 },
    { name: 'Wed', Revenue: 6200, Commission: 620 },
    { name: 'Thu', Revenue: 7800, Commission: 780 },
    { name: 'Fri', Revenue: 9500, Commission: 950 },
    { name: 'Sat', Revenue: 11000, Commission: 1100 },
    { name: 'Sun', Revenue: 14000, Commission: 1400 },
];

export default function AdminAnalyticsChart() {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E7E0D8" />
                <XAxis dataKey="name" stroke="#78716C" fontSize={11} />
                <YAxis stroke="#78716C" fontSize={11} />
                <Tooltip contentStyle={{ backgroundColor: '#FFFFFF', borderColor: '#E7E0D8' }} />
                <Legend />
                <Line type="monotone" dataKey="Revenue" stroke="#EAB308" activeDot={{ r: 8 }} />
                <Line type="monotone" dataKey="Commission" stroke="#D97706" />
            </LineChart>
        </ResponsiveContainer>
    );
}
