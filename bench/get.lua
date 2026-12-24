local c = {}; for l in io.lines("/tmp/cookies") do c[#c+1] = l end
request = function() return wrk.format("GET", nil, { Cookie = c[math.random(#c)] }) end
